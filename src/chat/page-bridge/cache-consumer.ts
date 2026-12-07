/* Cache-consumer handshake and recovery events: replay, clear and rejected-batch handling. */
import { env } from './state';
import { liveClient } from './context';
import { announceNativeCache } from './directory';
import {
  nativeEventRef,
  nativeRoomEvents,
  runNativeCapture,
  seedNativeTimelines,
  weakEventRef
} from './native-capture';
import type { HistoryRoomState, MatrixRoom, WeakOrDirectEventRef } from './types';

export function installCacheConsumer() {
  document.addEventListener('rcs-message-cache-listening', (event) => {
    const replay = !env.cacheConsumerReady || event?.detail === 'resume';
    env.cacheConsumerReady = true;
    if (replay && env.nativeCapture && liveClient()) {
      // The page client can become ready before isolated content scripts attach, or chat indexing may resume.
      // Replay its already-loaded snapshot once, rather than deduplicating data
      // that was emitted while nobody could persist it.
      env.captureSignatures.clear();
      env.capturedIdentities.clear();
      env.capturedCoverage.clear();
      env.nativeCapture.snapshots.clear();
      seedNativeTimelines(env.nativeCapture, { force: true });
      // The original connection announcement may have preceded the isolated
      // consumer too. Replay it so disk-only history imports without search.
      announceNativeCache(env.nativeCapture, { force: true });
    }
  });
}

export function installCacheRecovery() {
  document.addEventListener('rcs-message-cache-reset', (event) => {
    let value: { owner?: string };
    try {
      value = JSON.parse(event.detail);
    } catch {
      return;
    }
    const owner = value?.owner,
      client = env.lastWatchedClient?.deref();
    if (!owner || owner !== env.knownOwner || (client && client.getUserId?.() !== owner)) return;
    env.captureSignatures.clear();
    env.capturedIdentities.clear();
    env.capturedCoverage.clear();
    env.histories.clear();
    env.backfillFreshnessAt.delete(owner);
    if (env.nativeCapture) {
      // Clear cancels pre-clear snapshot jobs. Existing tails form the baseline;
      // unchanged syncs must not immediately refill data the user just cleared.
      env.nativeCapture = {
        ...env.watchBinding!,
        pending: new Map(),
        snapshots: new Map(),
        task: null,
        recovery: null,
        incomplete: false,
        missing: new Set()
      };
    }
    if (!client) return;
    // A reconnect of the same native client must honor the clear too, without
    // keeping its event objects alive while its host is detached.
    const rooms = new Map<string, WeakOrDirectEventRef[]>();
    for (const room of client.getRooms?.() || [])
      try {
        const refs = nativeRoomEvents(room)!.map((event) => weakEventRef(nativeEventRef(event)));
        env.nativeCapture?.snapshots.set(room.roomId, refs);
        if (refs.length) rooms.set(room.roomId, refs);
      } catch {}
    env.clearBaselines.set(client, { owner, rooms });
  });
  document.addEventListener('rcs-message-cache-rejected', (event) => {
    let value: {
      owner?: string;
      id?: string;
      roomId?: string;
      events?: { roomId?: string; id?: string; sender?: string }[];
      identities?: string[];
    };
    try {
      value = JSON.parse(event.detail);
    } catch {
      return;
    }
    const state = env.nativeCapture;
    if (
      !state ||
      value?.owner !== state.owner ||
      !liveClient() ||
      typeof value.id !== 'string' ||
      !Array.isArray(value.events)
    )
      return;
    const rooms = new Set(value.roomId ? [value.roomId] : []),
      wanted = new Map<string, Set<string>>();
    for (const item of value.events) {
      if (typeof item.roomId !== 'string' || typeof item.id !== 'string') continue;
      rooms.add(item.roomId);
      if (!wanted.has(item.roomId)) wanted.set(item.roomId, new Set());
      wanted.get(item.roomId)!.add(item.id);
      state.missing.add(item.roomId + '\n' + item.id);
      env.captureSignatures.delete(item.roomId + '\n' + item.id);
      if (item.sender) env.capturedIdentities.delete(item.sender);
    }
    const identities = Array.isArray(value.identities) ? value.identities : [];
    for (const id of identities) env.capturedIdentities.delete(id);
    for (let i = 0; i < identities.length; i += 200)
      state.pending.set('identity-recovery:' + i, { identities: identities.slice(i, i + 200) });
    state.recovery = value.id;
    for (const id of rooms) {
      env.capturedCoverage.delete(id);
      const native = state.client.getRoom?.(id),
        history = env.histories.get(state.owner, id, false) as HistoryRoomState | undefined;
      const add = (key: string, source: { history?: HistoryRoomState; native?: MatrixRoom }) => {
        const before = state.pending.get(key)?.wanted,
          ids = wanted.get(id);
        state.pending.set(key, {
          ...source,
          roomId: id,
          force: true,
          ...(ids?.size ? { wanted: new Set([...(before || []), ...ids]) } : {})
        });
      };
      if (history?.owner === state.owner) add('history-recovery:' + id, { history });
      if (native) add('native-recovery:' + id, { native });
      if (!native && history?.owner !== state.owner) state.incomplete = true;
    }
    state.failed = false;
    runNativeCapture(state);
  });
}
