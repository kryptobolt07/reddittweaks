/* Native client lifecycle, directory snapshots and request coordination. */
import { env } from './state';
import { storeControl } from './cache-events';
import { pumpClassifier } from './classify';
import { liveClient } from './context';
import { profileCache, rememberMembers } from './identity';
import { captureNativeRoom, seedNativeTimelines } from './native-capture';
import { nativeHistoryEvent } from './native-events';
import { check, delay, emit, problem } from './protocol';
import { unreadCount } from './room-records';
import type {
  BridgeContext,
  BridgeJob,
  BridgeProblemError,
  MatrixEventLike,
  MatrixEventWrapper,
  MatrixRawEvent,
  MatrixRoom,
  MatrixThread,
  NativeCaptureState,
  TrafficResponse,
  TrafficWaiter,
  WatchBinding
} from './types';

let activityTimer: ReturnType<typeof setTimeout> | null = null;
let watchTimer: ReturnType<typeof setTimeout> | undefined;
const trafficWaiters = new Map<string, TrafficWaiter>();
const localCooldowns = new Map<string, number>();
const nativeHandlers = new Map<string, (...values: unknown[]) => void>();
export function directoryContext(ctx: BridgeContext) {
  const owner = ctx.client.getUserId();
  const rooms = (ctx.client.getRooms?.() || []).filter((room) => owned(ctx, room?.roomId));
  const map = ctx.client.getAccountData?.('m.direct')?.getContent() || {};
  const idSet = new Set<string>();
  const roomMeta: Record<string, Record<string, unknown>> = {};
  for (const room of rooms) {
    if (typeof room?.roomId === 'string') idSet.add(room.roomId);
    const event =
      room.getStateEvents?.('com.reddit.chat.type', '') ||
      room.currentState?.getStateEvents?.('com.reddit.chat.type', '');
    const unread = unreadCount(room);
    roomMeta[room.roomId] = {
      membership: room.getMyMembership?.() || '',
      type: event?.getContent?.()?.type || '',
      name: room.name || '',
      ...(unread !== undefined ? { unreadCount: unread } : {}),
      hasParticipants: (room.getMembers?.() || []).some(
        (member) => member.userId !== owner && ['join', 'invite'].includes(member.membership)
      )
    };
  }
  for (const list of Object.values(map))
    if (Array.isArray(list))
      for (const id of list)
        if (
          typeof id === 'string' &&
          (!ctx.client.getRoom?.(id) || owned(ctx, id)) &&
          (env.knownConversations.has(id) || owned(ctx, id))
        )
          idSet.add(id);
  const ids = [...idSet].sort();
  return {
    owner,
    ids,
    roomMeta,
    revision: JSON.stringify(ids),
    metadataVersion: env.metadataVersion,
    changedIds: [...env.changedRooms],
    profileChangedIds: [...env.profileChangedRooms]
  };
}
// Reddit's chat cache can still hold the previous account's rooms after a switch. Nothing of a room is saved until it
// is known to be this account's (chat-ownership.js).
export function owned(ctx: BridgeContext, roomId: string, events?: unknown[]) {
  return RCSChatOwnership!.owns(ctx.client, roomId, events as RCSOwnershipEvent[] | undefined);
}
let ownershipTimer: ReturnType<typeof setTimeout> | null = null;
export function checkHeldRooms(state: NativeCaptureState | null | undefined) {
  if (
    !state ||
    ownershipTimer ||
    Date.now() < (state.askAfter || 0) ||
    !env.cacheConsumerReady ||
    !RCSChatOwnership!.needsCheck(state.client)
  )
    return;
  ownershipTimer = setTimeout(async () => {
    ownershipTimer = null;
    const current = () =>
      env.nativeCapture === state && liveClient() && RCSChatOwnership!.needsCheck(state.client);
    const client = state.client,
      job: BridgeJob = { owner: state.owner, binding: env.watchBinding, priority: 'background', loaded: 0 };
    if (!current() || typeof client.getRoomList !== 'function' || !client.isInitialSyncComplete?.()) return;
    state.askAfter = Date.now() + 300000;
    try {
      // Answers only while chat search is on.
      if (!(await storeControl('coverage', state.owner, { roomIds: [] }, job)) || !current()) return;
      let cursor: string | null = null;
      const seen = new Set<string>();
      while (true) {
        const options: Record<string, unknown> = { page_size: 200 };
        if (cursor) options.next_batch = cursor;
        const data = await retryRead(() => client.getRoomList!(options), job);
        check(job);
        if (!data || typeof data !== 'object' || (data.rooms != null && !Array.isArray(data.rooms))) return;
        for (const raw of data.rooms || []) RCSChatOwnership!.confirm(client, raw?.room_id);
        const next = data.next_batch;
        if (!next) break;
        if (typeof next !== 'string' || seen.has(next) || !data.rooms?.length) return;
        seen.add(next);
        cursor = next;
      }
      RCSChatOwnership!.checked(client);
      state.askAfter = 0;
    } catch {
      /* Asked again after a later sync. */
    }
  }, 3000);
}
export function detachNativeClient() {
  clearTimeout(ownershipTimer!);
  ownershipTimer = null;
  clearTimeout(watchTimer);
  clearTimeout(activityTimer!);
  activityTimer = null;
  const client = env.watchedClient;
  env.watchBinding = null;
  env.watchedClient = null;
  env.watchedHost = null;
  env.watchedOwner = '';
  env.nativeCapture = null;
  RCSNativeIdentities!.setClient(null);
  const off = client?.off || client?.removeListener;
  if (off)
    for (const [type, handler] of nativeHandlers)
      try {
        off.call(client, type, handler);
      } catch {
        /* Keep detaching the other listeners. */
      }
  nativeHandlers.clear();
  env.changedRooms.clear();
  env.profileChangedRooms.clear();
  env.metadataVersion = 0;
  env.captureSignatures.clear();
  env.capturedIdentities.clear();
  env.capturedCoverage.clear();
}
export function watchDirectory({ client, matrix }: BridgeContext) {
  const owner = client?.getUserId?.();
  if (!owner || !matrix?.isConnected || matrix.client !== client) return;
  if (env.watchedClient === client && env.watchedOwner === owner && env.watchedHost === matrix) return;
  detachNativeClient();
  if (env.knownOwner !== owner) {
    if (env.knownOwner) env.classifier.wanted.clear();
    env.knownConversations.clear();
    env.knownRoomStates.clear();
    env.histories.clear();
    env.knownOwner = owner;
  }
  env.watchedClient = client;
  env.watchedOwner = owner;
  env.watchedHost = matrix;
  env.lastWatchedClient = new WeakRef(client);
  RCSNativeIdentities!.setClient(client);
  RCSChatOwnership!.track(client);
  // Retain only the native client, never the DOM discovery context and its shadow roots.
  const binding: WatchBinding = { client, owner };
  env.watchBinding = binding;
  env.nativeCapture = {
    ...binding,
    pending: new Map(),
    snapshots: new Map(),
    task: null,
    recovery: null,
    incomplete: false,
    missing: new Set()
  };
  env.watchedSignature = JSON.stringify(directoryContext(binding));
  queueMicrotask(() => pumpClassifier());
  // Native callbacks must never interrupt Reddit or write an event using a
  // replacement client's account. A queued old callback is ignored too.
  const guarded =
    (operation: (...values: unknown[]) => void) =>
    (...values: unknown[]) => {
      try {
        if (env.watchBinding !== binding || !liveClient()) return;
        operation(...values);
      } catch {
        /* Future native event models must fail open. */
      }
    };
  if (client.on)
    for (const type of [
      'sync',
      'Room',
      'deleteRoom',
      'accountData',
      'Room.name',
      'Room.timeline',
      'Room.localEchoUpdated',
      'Room.receipt',
      'Room.unreadNotifications',
      'Room.redaction',
      'Thread.update',
      'Thread.newReply',
      'RoomState.events',
      'RoomMember.name',
      'event'
    ]) {
      const handler = guarded((...values: unknown[]) => {
        if (type === 'Room.receipt' || type === 'Room.unreadNotifications') {
          // Receipts arrive in bursts (every member, every room); one snapshot of every room per burst is enough.
          if (!activityTimer)
            activityTimer = setTimeout(() => {
              activityTimer = null;
              guarded(() =>
                document.dispatchEvent(
                  new CustomEvent('rcs-conversation-activity', {
                    detail: JSON.stringify(directoryContext(binding))
                  })
                )
              )();
            }, 100);
          return;
        }
        if (type === 'event') nativeHistoryEvent(values[0] as MatrixEventLike);
        else {
          if (['Room.timeline', 'Room.localEchoUpdated', 'Room.redaction', 'RoomState.events'].includes(type))
            nativeHistoryEvent(values[0] as MatrixEventLike, (values[1] as MatrixRoom | undefined)?.roomId);
          if (type === 'Thread.update' || type === 'Thread.newReply') {
            const thread = values.find((value) => (value as MatrixThread | undefined)?.rootEvent) as
                | MatrixThread
                | undefined,
              root = thread?.rootEvent as (MatrixEventWrapper & { room_id?: string }) | undefined;
            const roomId = thread?.roomId || root?.getRoomId?.() || root?.event?.room_id || root?.room_id;
            if (root) nativeHistoryEvent(root, roomId);
            const native = roomId && client.getRoom?.(roomId);
            if (
              (native as MatrixRoom | undefined)?.roomId === roomId &&
              typeof (native as MatrixRoom | undefined)?.getThreads === 'function'
            )
              captureNativeRoom(binding, native as MatrixRoom);
            else seedNativeTimelines(binding);
          }
          if (type === 'sync') {
            announceNativeCache(binding);
            if (env.nativeCapture) checkHeldRooms(env.nativeCapture);
            // Steady-state SYNCING -> SYNCING heartbeats already deliver any actual changes via
            // targeted Room / Room.timeline / RoomState / Thread / accountData events; avoid
            // re-scanning all 1,000+ rooms (client.getRooms + getThreads + directoryContext) on every heartbeat.
            if (values[0] === 'SYNCING' && values[1] === 'SYNCING') return;
            seedNativeTimelines(binding);
          }
          if (type === 'Room') captureNativeRoom(binding, values[0] as MatrixRoom);
          signalDirectory(type, ...values);
        }
      });
      nativeHandlers.set(type, handler);
      client.on(type, handler);
    }
  seedNativeTimelines(binding);
  announceNativeCache(binding);
}
export function announceNativeCache(ctx: BridgeContext, { force = false } = {}) {
  const state = env.nativeCapture;
  if (state?.client !== ctx.client || state.owner !== ctx.client.getUserId()) return;
  const db = ctx.client.store?.backend?.db,
    sourceReady = db?.name === 'reddit-chat-store' && db.objectStoreNames?.contains('room_timeline');
  if (!force && state.announced && (!sourceReady || state.localSource === db)) return;
  if (sourceReady && state.localSource && state.localSource !== db) state.attachment = crypto.randomUUID();
  state.announced = true;
  state.localSource = sourceReady ? db : null;
  state.attachment ||= crypto.randomUUID();
  document.dispatchEvent(
    new CustomEvent('rcs-message-cache-connected', {
      detail: JSON.stringify({
        owner: state.owner,
        attachment: state.attachment,
        sourceReady: Boolean(sourceReady)
      })
    })
  );
}
export function signalDirectory(type: string, ...values: unknown[]) {
  for (const value of values) {
    type SignalVal = MatrixEventWrapper & { roomId?: string; room_id?: string; name?: string };
    const id =
      (value as SignalVal | undefined)?.getRoomId?.() ||
      (value as SignalVal | undefined)?.roomId ||
      (value as SignalVal | undefined)?.room_id ||
      (value as SignalVal | undefined)?.event?.room_id;
    if (id) {
      env.changedRooms.add(id);
      env.metadataVersion++;
    }
    const raw = (value as SignalVal | undefined)?.event || (value as MatrixRawEvent | undefined);
    if (
      raw?.type === 'm.room.member' &&
      env.watchedClient &&
      (!id || owned({ client: env.watchedClient }, id, [raw]))
    ) {
      const ctx: BridgeContext = { client: env.watchedClient },
        saved = profileCache(ctx).get(raw.state_key!);
      if (id && saved && (raw.origin_server_ts || 0) > (saved.verifiedAt || 0))
        env.profileChangedRooms.add(id);
      rememberMembers([raw], ctx);
    }
    if (
      id &&
      type === 'Room.name' &&
      ['[deleted]', 'Someone'].includes((value as SignalVal | undefined)?.name!) &&
      env.knownConversations.get(id)?.type === 'direct'
    )
      env.profileChangedRooms.add(id);
  }
  clearTimeout(watchTimer);
  watchTimer = setTimeout(() => {
    if (!env.watchedClient || env.watchedClient.getUserId() !== env.watchedOwner) return;
    const ctx: BridgeContext = { client: env.watchedClient };
    const value = directoryContext(ctx);
    const signature = JSON.stringify(value);
    if (signature === env.watchedSignature) return;
    env.watchedSignature = signature;
    document.dispatchEvent(new CustomEvent('rcs-directory-changed', { detail: signature }));
  }, 350);
}
export function traffic(
  action: string,
  job: { owner?: string },
  parameters: Record<string, unknown> = {}
): Promise<TrafficResponse> {
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (action === 'traffic-acquire') {
        // Keep listening a while for a late grant, so it can be released.
        trafficWaiters.set(id, {
          late: true,
          owner: job.owner,
          timer: setTimeout(() => trafficWaiters.delete(id), 130000)
        });
      } else trafficWaiters.delete(id);
      reject(problem('Request coordination timed out. Please retry.'));
    }, Number(window.__rcsTrafficTimeoutMs) || 10000);
    trafficWaiters.set(id, { resolve, reject, timer });
    document.dispatchEvent(
      new CustomEvent('rcs-traffic-request', {
        detail: JSON.stringify({ id, action, owner: job.owner, ...parameters })
      })
    );
  });
}
export async function waitUntil(
  until: number,
  job: BridgeJob,
  label = 'Waiting for Reddit’s request limit…'
) {
  let notified = 0;
  while (Date.now() < until) {
    check(job);
    if (Date.now() - notified > 10000) {
      if (job.request) emit(job.request, { progress: { label, loaded: job.loaded || 0 } });
      notified = Date.now();
    }
    await delay(Math.min(250, until - Date.now()));
  }
  check(job);
}
export async function coordinatedRead<T>(operation: () => Promise<T>, job: BridgeJob): Promise<T> {
  check(job);
  if (job.optional && (localCooldowns.get(job.owner!) || 0) > Date.now())
    throw problem('Sender details are unavailable for now.');
  await waitUntil(localCooldowns.get(job.owner!) || 0, job);
  let claim = await traffic('traffic-acquire', job, { priority: job.priority });
  if (job.optional && claim.busy) throw problem('Sender details are unavailable for now.');
  while (claim.busy) {
    await waitUntil(
      Date.now() + claim.waitMs!,
      job,
      claim.cooldown ? 'Waiting for Reddit’s request limit…' : 'Waiting for another search request…'
    );
    claim = await traffic('traffic-acquire', job, { priority: job.priority });
  }
  let renewal: ReturnType<typeof setInterval> | undefined,
    guard: ReturnType<typeof setInterval> | undefined,
    deadline: ReturnType<typeof setTimeout> | undefined;
  if (claim.token)
    renewal = setInterval(() => traffic('traffic-renew', job, { token: claim.token }).catch(() => {}), 20000);
  try {
    check(job);
    const interrupted = new Promise<never>((_, reject) => {
      guard = setInterval(() => {
        try {
          check(job);
        } catch (error) {
          reject(error);
        }
      }, 50);
      deadline = setTimeout(
        () => reject(problem('Reddit stopped responding. Saved results are kept; try again.')),
        job.timeoutMs || 60000
      );
    });
    return await Promise.race([operation(), interrupted]);
  } finally {
    clearInterval(guard);
    clearTimeout(deadline);
    clearInterval(renewal);
    if (claim.token) await traffic('traffic-release', job, { token: claim.token }).catch(() => {});
  }
}
export async function retryRead<T>(operation: () => Promise<T>, job: BridgeJob): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    check(job);
    try {
      return await coordinatedRead(operation, job);
    } catch (error) {
      const status =
        (error as BridgeProblemError).httpStatus ||
        (error as BridgeProblemError).status ||
        (error as BridgeProblemError).response?.status;
      const limited = status === 429 || (error as BridgeProblemError).errcode === 'M_LIMIT_EXCEEDED';
      if (!(limited || status! >= 500 || (error as Error).name === 'ConnectionError')) throw error;
      const headers =
        (error as BridgeProblemError).headers ||
        (error as BridgeProblemError).httpHeaders ||
        (error as BridgeProblemError).response?.headers;
      const retryAfter =
        headers?.get?.('Retry-After') || headers?.['retry-after'] || headers?.['Retry-After'];
      const headerDelay =
        retryAfter === undefined
          ? 0
          : Number.isFinite(Number(retryAfter))
            ? Number(retryAfter) * 1000
            : Math.max(0, Date.parse(retryAfter!) - Date.now());
      // Server hints are advisory: never wait or block longer than an hour.
      const wait = Math.min(
        3600000,
        Math.max(
          0,
          headerDelay || 0,
          (error as BridgeProblemError).data?.retry_after_ms || 0,
          (error as BridgeProblemError).retry_after_ms || 0,
          (limited ? 30000 : 1000) * 2 ** attempt
        )
      );
      const until = Date.now() + wait;
      localCooldowns.set(job.owner!, Math.max(localCooldowns.get(job.owner!) || 0, until));
      if (limited) await traffic('traffic-cooldown', job, { until });
      if (job.optional) throw error;
      if (attempt >= 4) throw error;
      await waitUntil(
        until,
        job,
        limited ? 'Waiting for Reddit’s request limit…' : 'Retrying after a connection error…'
      );
    }
  }
}

export function installDirectoryListeners() {
  document.addEventListener('rcs-chat-rooms-confirmed', () => {
    const state = env.nativeCapture;
    if (!state || !liveClient()) return;
    seedNativeTimelines(state);
    if (state.importHeld) {
      state.importHeld = false;
      state.attachment = crypto.randomUUID();
      announceNativeCache(state, { force: true });
    }
    signalDirectory('Room');
  });
  document.addEventListener('rcs-traffic-response', (event) => {
    let value: TrafficResponse;
    try {
      value = JSON.parse(event.detail);
    } catch {
      return;
    }
    const waiter = trafficWaiters.get(value?.id!);
    if (!waiter) return;
    trafficWaiters.delete(value.id!);
    clearTimeout(waiter.timer);
    // A permit granted after this page stopped waiting would hold its slot until it expired: hand it back.
    if (waiter.late) {
      if (value.ok && value.token)
        traffic('traffic-release', { owner: waiter.owner }, { token: value.token }).catch(() => {});
      return;
    }
    value.ok
      ? waiter.resolve!(value)
      : waiter.reject!(problem('Request coordination unavailable. Please retry.'));
  });
}
