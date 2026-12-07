/* History searches: live timeline reads, date windows and progress reporting. */
import { env } from './state';
import { previewMetadata, publishCache, storeControl } from './cache-events';
import { retryRead } from './directory';
import { historyIdentity, listOf, profiles, rememberMembers, rememberRenderedIdentities } from './identity';
import { flushNativeCache } from './native-capture';
import { check, emit, problem } from './protocol';
import { cachedRoom, stateOf } from './room-records';
import type {
  BridgeContext,
  BridgeJob,
  BridgeProblemError,
  BridgeRequest,
  CacheCoverage,
  DateRangeInput,
  HistoryRoomState,
  MatrixEventContent,
  MatrixEventLike,
  MatrixEventWrapper,
  MatrixRawEvent,
  PersistedThreadInfo,
  RawStateEvent,
  SpanMeta
} from './types';

export function projectHistory(room: HistoryRoomState, ctx: BridgeContext, ids?: string[] | null) {
  return env.histories.project(
    room,
    (id) => historyIdentity(ctx, id),
    ids,
    (content, type) => previewMetadata(content as MatrixEventContent, type, ctx.client)
  );
}
export function nativeEventLoaded(ctx: BridgeContext, roomId: string, eventId: string) {
  const room = ctx.client.getRoom?.(roomId);
  // Persistent search/history caches cannot establish that Reddit can already
  // render this event. Only skip its loader for an event in the native model.
  try {
    return Boolean(
      room?.findEventById?.(eventId) || room?.getUnfilteredTimelineSet?.()?.findEventById?.(eventId)
    );
  } catch {
    return false;
  }
}
export async function prepareNavigation(ctx: BridgeContext, job: BridgeJob, roomId: string) {
  if (ctx.client.getRoom?.(roomId)) return;
  const record = env.knownConversations.get(roomId);
  const cached = env.knownRoomStates.get(roomId);
  if (cached?.chunk && ctx.client.storeInactiveRoom) {
    check(job);
    ctx.client.storeInactiveRoom(cached);
    return;
  }
  if (record?.type && !['direct', 'reddit_titled_direct'].includes(record.type)) return;
  if (!record?.participantIds?.[0] || !ctx.client.getRoomList || !ctx.client.storeInactiveRoom) return;
  const data = await retryRead(
    () =>
      ctx.client.getRoomList!({
        with_user: record.participantIds[0],
        type: 'direct',
        include: { state: true, timeline: true }
      }),
    job
  );
  const raw = data.rooms?.find((room) => room.room_id === roomId);
  if (!raw) throw problem('This conversation is no longer available to your account.');
  check(job);
  rememberMembers(stateOf(raw), ctx);
  publishCache(ctx, roomId, listOf(raw.chunk || raw.timeline), 'navigation');
  ctx.client.storeInactiveRoom(raw);
}
export function sequence(event: { seq_id?: number | string }) {
  const end = String(event.seq_id ?? '')
    .split('.')
    .at(-1);
  const number = Number(end?.replace(/^[a-z]/i, ''));
  return end && Number.isSafeInteger(number) && number >= 0 ? number : null;
}
export function historyProgress(
  ctx: BridgeContext,
  job: BridgeJob,
  room: HistoryRoomState,
  label: string,
  ids?: string[]
) {
  job.loaded = room.events.size;
  rememberRenderedIdentities(ctx);
  emit(job.request, {
    progress: {
      loaded: room.events.size,
      label,
      records: projectHistory(room, ctx, ids),
      redacted: [...room.removed],
      complete: room.complete
    }
  });
}
export function historyDateStart(dates: DateRangeInput | undefined) {
  if (!dates?.from) return -Infinity;
  const value = dates.from;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw problem('Choose a valid start date.');
  const [y, m, d] = value.split('-').map(Number),
    date = new Date(y, m - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d)
    throw problem('Choose a valid start date.');
  return date.getTime();
}
export function historyDateEnd(dates: DateRangeInput | undefined) {
  if (!dates?.to) return Infinity;
  const date = new Date(historyDateStart({ from: dates.to }));
  date.setDate(date.getDate() + 1);
  return date.getTime();
}
export function scopeCoversDate(scope: RCSHistoryScope, start: number) {
  return (
    scope.done ||
    (Number.isFinite(start) && scope.headVerified && scope.dateOrderSafe && scope.coveredStart < start)
  );
}
export function rangeCovered(room: HistoryRoomState, start: number) {
  return (
    scopeCoversDate(env.histories.scope(room, ''), start) &&
    [...room.roots.keys()].every(
      (parent) => scopeCoversDate(env.histories.scope(room, parent), start) && !room.dirtyThreads.has(parent)
    )
  );
}
export async function readTimeline(
  ctx: BridgeContext,
  job: BridgeJob,
  room: HistoryRoomState,
  parent: string,
  refresh = false
) {
  const scope = env.histories.scope(room, parent);
  if (scope.done && !refresh) return;
  if (!refresh && scopeCoversDate(scope, job.dateStart?.() ?? -Infinity)) return;
  const persistedSpans = (room.persistedCoverage?.spans?.[parent] || []).slice().sort((a, b) => a.hi - b.hi);
  let topSpan = !scope.headVerified && persistedSpans.length ? persistedSpans.at(-1)! : null;
  if (topSpan) room.resumedFromStore = true;
  const wasDone = scope.done,
    refreshing = scope.headVerified && refresh,
    resumeCursor = scope.cursor;
  const baseline = refreshing ? new Set(scope.verifiedIds) : null;
  const rootCount = room.roots.get(parent)?.count || 0;
  let cursor = refreshing ? null : scope.cursor;
  while (true) {
    check(job);
    const params: Record<string, unknown> = { dir: 'b', before: 100, include: 'timeline,state' };
    if (parent) params.parent = parent;
    if (cursor !== null) params.seq = String(cursor);
    const data = await retryRead(
      () =>
        ctx.client.http.authedRequest<{ state?: RawStateEvent[]; events?: MatrixRawEvent[] }>(
          'GET',
          '/rooms/' + encodeURIComponent(room.roomId) + '/events',
          params
        ),
      job
    );
    check(job);
    rememberMembers(listOf(data.state), ctx);
    if (!Array.isArray(data.events))
      throw problem('Reddit returned an unexpected message history. Search is incomplete.');
    rememberMembers(data.events as RawStateEvent[], ctx);
    let overlap = false;
    const changed = new Set<string>();
    const legacyLatestId = room.persistedCoverage?.legacyComplete ? room.persistedCoverage.latest?.e : '';
    let overlapLegacy = false;
    for (const event of data.events)
      if (event.event_id) {
        if (baseline?.has(event.event_id)) overlap = true;
        if (legacyLatestId && event.event_id === legacyLatestId) overlapLegacy = true;
        for (const id of env.histories.accept(room, event)) changed.add(id);
        scope.verifiedIds.add(event.event_id);
      }
    const values = data.events.map(sequence).filter((value): value is number => value !== null);
    if (data.events.length && !values.length)
      throw problem('Reddit did not provide a history cursor. Search is incomplete.');
    const oldest = values.length ? Math.min(...values) : 0;
    const newest = values.length ? Math.max(...values) : cursor !== null ? cursor : 0;
    const reqHi = cursor !== null ? cursor : newest;
    const dated = data.events
      .filter((event) => ['m.room.message', 'm.sticker'].includes(event.type))
      .sort((a, b) => sequence(a)! - sequence(b)!);
    let tLo = 0,
      tHi = 0;
    if (dated.length) {
      tLo = dated[0].origin_server_ts || 0;
      tHi = dated.at(-1)!.origin_server_ts || 0;
      const chronological = dated.every(
        (event, i) =>
          Number.isFinite(event.origin_server_ts) &&
          event.origin_server_ts! > 0 &&
          (!i || event.origin_server_ts! >= dated[i - 1].origin_server_ts!)
      );
      if (
        !chronological ||
        (scope.headVerified &&
          !refreshing &&
          chronological &&
          dated.at(-1)!.origin_server_ts! > scope.coveredStart)
      )
        scope.dateOrderSafe = false;
      if (chronological) scope.coveredStart = Math.min(scope.coveredStart, dated[0].origin_server_ts!);
    }
    if (scope.cursor === null || refreshing) scope.headVerified = true;
    const touchesPersisted = Boolean(topSpan && (!data.events.length || oldest <= topSpan.hi + 1));
    const hasCreate = !parent && data.events.some((event) => event?.type === 'm.room.create');
    const done =
      !data.events.length ||
      oldest === 0 ||
      hasCreate ||
      (overlap && wasDone) ||
      Boolean(touchesPersisted && topSpan!.bottom) ||
      Boolean(!parent && overlapLegacy);
    const spanMeta: SpanMeta = {
      p: parent,
      lo: touchesPersisted ? Math.min(oldest, topSpan!.lo) : oldest,
      hi: Math.max(reqHi, newest),
      tLo,
      tHi,
      bottom: Boolean(done && (!overlap || wasDone)),
      src: 'history',
      ...(overlapLegacy ? { overlapLegacy: true } : {})
    };
    publishCache(
      ctx,
      room.roomId,
      data.events,
      'history-page',
      room.dirtyThreads.size ? { complete: false, dateComplete: false } : undefined,
      [],
      spanMeta
    );
    if (done) {
      env.histories.finishScope(room, parent);
      if (!parent || (room.roots.get(parent)?.count || 0) <= rootCount) room.dirtyThreads.delete(parent);
    } else if (touchesPersisted) {
      // Head gap closed: jump straight below the persisted span without refetching its messages.
      const jumped = topSpan!.lo - 1;
      if (topSpan!.tLo > 0) scope.coveredStart = Math.min(scope.coveredStart, topSpan!.tLo);
      topSpan = null;
      if (jumped < 0) {
        env.histories.finishScope(room, parent);
      } else {
        cursor = jumped;
        scope.cursor = scope.cursor === null ? jumped : Math.min(scope.cursor, jumped);
      }
    } else {
      const next =
        refreshing && overlap && resumeCursor !== null ? Math.min(oldest - 1, resumeCursor) : oldest - 1;
      if (cursor !== null && next >= cursor)
        throw problem('Reddit history pagination stopped advancing. Search is incomplete.');
      cursor = next;
      scope.cursor = scope.cursor === null ? next : Math.min(scope.cursor, next);
    }
    env.histories.readiness(room);
    historyProgress(ctx, job, room, parent ? 'Searching replies…' : 'Searching older messages…', [
      ...changed
    ]);
    if (scope.done || scopeCoversDate(scope, job.dateStart?.() ?? -Infinity)) {
      if (parent && (room.roots.get(parent)?.count || 0) <= rootCount) room.dirtyThreads.delete(parent);
      return;
    }
  }
}
export const previewMessage = (event: MatrixRawEvent) =>
  ['m.room.message', 'm.sticker'].includes(event?.type) &&
  event.content?.['m.relates_to']?.rel_type !== 'm.replace' &&
  !event.unsigned?.redacted_because &&
  Object.keys(event.content || {}).length > 0;
export async function latest(ctx: BridgeContext, job: BridgeJob, request: BridgeRequest) {
  job.stage = 'latest messages';
  const roomIds = [...new Set(request.roomIds)].slice(0, 20),
    rooms: Record<string, string> = {};
  for (const roomId of roomIds) {
    check(job);
    let cursor: number | null = null,
      found = false,
      read = 0;
    try {
      for (let page = 0; page < 2 && !found; page++) {
        const params: Record<string, unknown> = { dir: 'b', before: 20, include: 'timeline' };
        if (cursor !== null) params.seq = String(cursor);
        const data = await retryRead(
          () =>
            ctx.client.http.authedRequest<{ events?: MatrixRawEvent[] }>(
              'GET',
              '/rooms/' + encodeURIComponent(roomId) + '/events',
              params
            ),
          job
        );
        check(job);
        const events = Array.isArray(data?.events) ? data.events : [];
        rememberMembers(events as RawStateEvent[], ctx);
        read += events.length;
        if (events.length) publishCache(ctx, roomId, events, 'directory');
        found = events.some(previewMessage);
        const seqs = events.map(sequence).filter((value): value is number => value !== null);
        if (!events.length || !seqs.length) break;
        const next = Math.min(...seqs) - 1;
        if (next < 0 || next === cursor) break;
        cursor = next;
      }
      rooms[roomId] = found ? 'found' : read ? 'none' : 'empty';
    } catch (error) {
      if (job.cancelled) throw error;
      rooms[roomId] =
        (error as BridgeProblemError).httpStatus === 403 || (error as BridgeProblemError).httpStatus === 404
          ? 'inaccessible'
          : 'failed';
    }
  }
  if (env.cacheConsumerReady) await flushNativeCache(job as { owner: string }, () => check(job));
  return { rooms };
}
export async function history(ctx: BridgeContext, job: BridgeJob, roomId: string, request: BridgeRequest) {
  job.stage = 'message history';
  rememberRenderedIdentities(ctx);
  const room = env.histories.get(job.owner!, roomId) as HistoryRoomState;
  job.requestedDates = job.requestedDates || request.dates || {};
  historyDateStart(job.requestedDates);
  historyDateEnd(job.requestedDates);
  if (!room.hydratedFromStore && env.cacheConsumerReady) {
    const covRes = await storeControl('coverage', job.owner!, { roomIds: [roomId] }, job).catch(() => null);
    room.hydratedFromStore = true;
    const savedCov = covRes?.rooms?.[roomId] || null;
    if (savedCov) {
      room.persistedCoverage = savedCov;
      for (const [p, info] of Object.entries(savedCov.threads || {}) as [string, PersistedThreadInfo][]) {
        if (!room.roots.has(p)) env.histories.rememberThread(room, p, info.root, info.count);
        const tspans = savedCov.spans?.[p] || [];
        const ttop = tspans.length ? tspans[tspans.length - 1] : null;
        if (!ttop?.bottom || info.dirty) room.dirtyThreads.add(p);
      }
    }
  }
  const native = ctx.client.getRoom?.(roomId);
  if (native) rememberMembers(stateOf(cachedRoom(native)), ctx);
  const live =
    native?.getLiveTimeline?.()?.getEvents?.() || native?.getUnfilteredTimelineSet?.()?.getEvents?.() || [];
  const cached = [
    ...live,
    ...(native?.getThreads?.() || []).flatMap(
      (thread) => [thread.rootEvent, ...(thread.events || [])].filter(Boolean) as MatrixEventLike[]
    )
  ];
  publishCache(ctx, roomId, cached, 'native-memory');
  for (const value of cached) {
    const raw = (value as MatrixEventWrapper).event || (value as MatrixRawEvent);
    if (!room.events.has(raw.event_id)) env.histories.accept(room, raw);
  }
  if (room.events.size) historyProgress(ctx, job, room, 'Searching cached messages…');
  if ((room.complete || rangeCovered(room, historyDateStart(job.requestedDates))) && !request.refresh) {
    job.historyMeta = {
      complete: room.complete,
      dateComplete: true,
      dates: job.requestedDates,
      redacted: [...room.removed],
      ...(room.resumedFromStore ? { resumedFromStore: true } : {})
    };
    publishCache(ctx, roomId, [], 'history-verified', job.historyMeta as unknown as CacheCoverage);
    if (env.cacheConsumerReady) await flushNativeCache(job as { owner: string }, () => check(job));
    return projectHistory(room, ctx);
  }
  let load = room.loading;
  if (!load) {
    load = { jobs: new Set(), promise: null };
    room.loading = load;
  }
  load.jobs.add(job);
  if (!load.promise) {
    const shared: BridgeJob = {
      binding: job.binding,
      owner: job.owner,
      priority: 'interactive',
      loaded: room.events.size,
      dateStart: () =>
        Math.min(
          ...[...load!.jobs]
            .filter((job) => !job.cancelled)
            .map((job) => historyDateStart(job.requestedDates))
        ),
      get cancelled() {
        return ![...load!.jobs].some((job) => !job.cancelled);
      },
      request: {
        broadcast: (fields) => {
          for (const subscriber of load!.jobs) if (!subscriber.cancelled) emit(subscriber.request, fields);
        }
      }
    };
    load.promise = (async () => {
      do {
        await readTimeline(ctx, shared, room, '', Boolean(request.refresh));
        for (const [parent] of room.roots)
          await readTimeline(
            ctx,
            shared,
            room,
            parent,
            Boolean(request.refresh) || room.dirtyThreads.has(parent)
          );
        await profiles(
          [...room.events.values()]
            .filter(
              (event) =>
                ['m.room.message', 'm.sticker'].includes(event.type) &&
                event.content?.['m.relates_to']?.rel_type !== 'm.replace' &&
                !room.removed.has(event.event_id) &&
                [...load!.jobs].some(
                  (job) =>
                    !job.cancelled &&
                    event.origin_server_ts! >= historyDateStart(job.requestedDates) &&
                    event.origin_server_ts! < historyDateEnd(job.requestedDates)
                )
            )
            .map((event) => event.sender),
          ctx,
          shared,
          { refresh: Boolean(request.refresh), optional: true }
        );
        check(shared);
        // A subscriber can widen dates or join during optional enrichment.
        // Continue the saved cursors before reporting its range as searched.
      } while (!rangeCovered(room, shared.dateStart!()));
      check(shared);
      env.histories.readiness(room);
      historyProgress(
        ctx,
        shared,
        room,
        room.complete
          ? 'Available history indexed'
          : rangeCovered(room, shared.dateStart!())
            ? 'Selected dates searched'
            : 'More replies are available'
      );
      return projectHistory(room, ctx);
    })().finally(() => {
      if (room.loading === load) room.loading = null;
      env.histories.trim();
    });
  }
  try {
    const records = await load.promise;
    check(job);
    job.historyMeta = {
      complete: room.complete,
      dateComplete: rangeCovered(room, historyDateStart(job.requestedDates)),
      dates: job.requestedDates,
      redacted: [...room.removed],
      ...(room.resumedFromStore ? { resumedFromStore: true } : {})
    };
    publishCache(ctx, roomId, [], 'history-verified', job.historyMeta as unknown as CacheCoverage);
    if (env.cacheConsumerReady) await flushNativeCache(job as { owner: string }, () => check(job));
    return records;
  } finally {
    load.jobs.delete(job);
  }
}
