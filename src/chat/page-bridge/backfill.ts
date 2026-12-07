/* Search-driven global backfill of Reddit’s local message cache. */
import { env } from './state';
import { publishCache, storeControl } from './cache-events';
import { retryRead } from './directory';
import { sequence } from './history';
import { listOf, rememberMembers } from './identity';
import { flushNativeCache } from './native-capture';
import { check, emit } from './protocol';
import { latestMessageTime } from './room-records';
import type {
  BackfillHeapItem,
  BackfillPlan,
  BackfillProgressInfo,
  BackfillRoomState,
  BackfillThreadState,
  BridgeContext,
  BridgeJob,
  BridgeProblemError,
  BridgeRequest,
  FreshRoomMeta,
  MatrixRawEvent,
  PersistedRoomCoverage,
  QueryCriteria,
  RawStateEvent,
  SpanMeta
} from './types';

const backfillReleasing = new Map<string, Promise<unknown>>();
// owner -> Promise (serializes rapid Stop -> Continue lease release on same tab)
export function releaseBackfillLease(job: BridgeJob | null | undefined) {
  const token = job?.leaseToken;
  if (!token) return Promise.resolve();
  job.leaseToken = '';
  const owner = job.owner!;
  const p = storeControl('backfill-lease', owner, { op: 'release', token })
    .catch(() => {})
    .finally(() => {
      if (backfillReleasing.get(owner) === p) backfillReleasing.delete(owner);
    });
  backfillReleasing.set(owner, p);
  return p;
}
export class MaxHeap<T> {
  declare items: T[];
  declare key: (item: T) => number;
  constructor(keyFn: (item: T) => number) {
    this.items = [];
    this.key = keyFn;
  }
  get size() {
    return this.items.length;
  }
  peek() {
    return this.items[0];
  }
  push(item: T) {
    const a = this.items;
    a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.key(a[p]) >= this.key(a[i])) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const a = this.items;
    if (!a.length) return;
    const top = a[0],
      last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      const n = a.length;
      while (true) {
        let best = i,
          l = i * 2 + 1,
          r = l + 1;
        if (l < n && this.key(a[l]) > this.key(a[best])) best = l;
        if (r < n && this.key(a[r]) > this.key(a[best])) best = r;
        if (best === i) break;
        [a[i], a[best]] = [a[best], a[i]];
        i = best;
      }
    }
    return top;
  }
}
export function mergeLocalSpan(spans: SpanMeta[], incoming: SpanMeta) {
  const overlapping: SpanMeta[] = [],
    kept: SpanMeta[] = [];
  for (const sp of spans) {
    if (sp.lo <= incoming.hi + 1 && incoming.lo <= sp.hi + 1) overlapping.push(sp);
    else kept.push(sp);
  }
  let lo = incoming.lo,
    hi = incoming.hi,
    tLo = incoming.tLo > 0 ? incoming.tLo : Infinity,
    tHi = incoming.tHi || 0,
    bottom = Boolean(incoming.bottom);
  for (const sp of overlapping) {
    if (sp.lo < lo) lo = sp.lo;
    if (sp.hi > hi) hi = sp.hi;
    if (sp.tLo > 0 && sp.tLo < tLo) tLo = sp.tLo;
    if (sp.tHi > tHi) tHi = sp.tHi;
    if (sp.bottom) bottom = true;
  }
  return [...kept, { lo, hi, tLo: Number.isFinite(tLo) ? tLo : 0, tHi, bottom }].sort((a, b) => a.hi - b.hi);
}
export function seqNumOf(value: unknown) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value !== 'string' || !value) return null;
  const end = value.split('.').at(-1),
    num = Number(end?.replace(/^[a-z]/i, ''));
  return end && Number.isSafeInteger(num) && num >= 0 ? num : null;
}
export async function backfill(ctx: BridgeContext, job: BridgeJob, request: BridgeRequest) {
  job.stage = 'older chat messages';
  const owner = job.owner!;
  // Runtime contract gate (M9): disable backfill cleanly if native client shape changed.
  if (
    typeof ctx.client?.http?.authedRequest !== 'function' ||
    typeof ctx.client?.getRoomList !== 'function'
  ) {
    return {
      state: 'unavailable',
      reason: 'contract',
      searchedRooms: 0,
      totalRooms: 0,
      inaccessibleCount: 0,
      unreadableCount: 0,
      requestsUsed: 0
    };
  }
  if (backfillReleasing.has(owner)) await backfillReleasing.get(owner);
  check(job);
  const lease = await storeControl('backfill-lease', owner, { op: 'acquire' }, job).catch(() => null);
  if (lease?.busy) {
    emit(job.request, { progress: { state: 'other-tab', label: 'Searching in another tab…' } });
    return {
      state: 'other-tab',
      searchedRooms: 0,
      totalRooms: 0,
      inaccessibleCount: 0,
      unreadableCount: 0,
      requestsUsed: 0
    };
  }
  job.leaseToken = lease?.token || '';
  let leaseTimer = job.leaseToken
    ? setInterval(() => {
        if (job.leaseToken)
          storeControl('backfill-lease', owner, { op: 'renew', token: job.leaseToken }).catch(() => {});
      }, 25000)
    : null;
  let requestsUsed = 0,
    eventsSinceFlush = 0,
    bytesSinceFlush = 0;
  const startedAt = Date.now();
  const cleanCriteria = (c: Partial<QueryCriteria> | null | undefined): QueryCriteria | null => {
    if (!c || typeof c !== 'object') return null;
    return {
      query: typeof c.query === 'string' ? c.query.slice(0, 1000) : '',
      from: ['all', 'me', 'them'].includes(c.from!) ? c.from! : 'all',
      wholeWord: Boolean(c.wholeWord),
      dates: {
        from: typeof c.dates?.from === 'string' ? c.dates.from : '',
        to: typeof c.dates?.to === 'string' ? c.dates.to : ''
      },
      ...(Array.isArray(c.roomIds)
        ? { roomIds: c.roomIds.filter((id) => typeof id === 'string' && id && id.length <= 1000) }
        : {})
    };
  };
  const normalizePlan = (
    p: (Partial<BackfillPlan> & { queryCriteria?: Partial<QueryCriteria> | null }) | undefined
  ): BackfillPlan => ({
    roomIds: Array.isArray(p?.roomIds)
      ? p.roomIds.filter((id) => typeof id === 'string' && id && id.length <= 1000)
      : null,
    excludeRoomIds: Array.isArray(p?.excludeRoomIds)
      ? p.excludeRoomIds.filter((id) => typeof id === 'string' && id && id.length <= 1000)
      : null,
    start: Number.isFinite(p?.start) ? p!.start! : -Infinity,
    end: Number.isFinite(p?.end) ? p!.end! : Infinity,
    maxRequests:
      Number.isInteger(p?.maxRequests) && p!.maxRequests! > 0 && p!.maxRequests! <= 5000
        ? p!.maxRequests!
        : 300,
    maxMs: Number.isFinite(p?.maxMs) && p!.maxMs! > 0 ? Math.min(p!.maxMs!, 1800000) : 180000,
    refreshHeads: Boolean(p?.refreshHeads),
    targetMatches:
      Number.isInteger(p?.targetMatches) && p!.targetMatches! > 0 && p!.targetMatches! <= 100000
        ? p!.targetMatches!
        : 0,
    queryCriteria: cleanCriteria(p?.queryCriteria)
  });
  const initialPlan = normalizePlan(request.plan || (request as unknown as Partial<BackfillPlan>));
  job.plan =
    job.retargeted && job.plan
      ? {
          ...initialPlan,
          ...job.plan,
          queryCriteria:
            job.plan.queryCriteria !== undefined
              ? cleanCriteria(job.plan.queryCriteria)
              : initialPlan.queryCriteria
        }
      : initialPlan;
  job.retargeted = false;

  try {
    // 1. Freshness check: one ids-only /rooms traversal per session (or when requested) for all rooms incl. modmail.
    let fresh = env.backfillFreshnessAt.get(owner);
    const staleFresh = !fresh || job.plan.refreshHeads || Date.now() - fresh.at > 600000;
    let headsChecked = Boolean(fresh);
    if (staleFresh) {
      const roomRoster = new Map<string, FreshRoomMeta>();
      let cursor: string | null = null;
      const seen = new Set<string>();
      while (true) {
        check(job);
        const opts: Record<string, unknown> = { page_size: 200, include: { timeline: true } };
        if (cursor) opts.next_batch = cursor;
        const data = await retryRead(() => ctx.client.getRoomList!(opts), job);
        check(job);
        if (!Array.isArray(data?.rooms)) break;
        for (const raw of data.rooms) {
          if (typeof raw?.room_id !== 'string') continue;
          const timelineEvents = listOf(raw.chunk || raw.timeline);
          RCSChatOwnership!.confirm(ctx.client, raw.room_id);
          if (timelineEvents.length) publishCache(ctx, raw.room_id, timelineEvents, 'directory');
          const saved = env.knownConversations.get(raw.room_id);
          roomRoster.set(raw.room_id, {
            roomId: raw.room_id,
            lastSeq: raw.last_seq_id != null ? String(raw.last_seq_id) : saved?.lastSeq || '',
            membership: raw.membership || saved?.membership || 'join',
            timestamp: Math.max(raw.timestamp || 0, latestMessageTime(raw), saved?.timestamp || 0)
          });
        }
        const next = data.next_batch;
        if (!next || typeof next !== 'string' || seen.has(next) || next === cursor || !data.rooms.length)
          break;
        seen.add(next);
        cursor = next;
      }
      fresh = { at: Date.now(), rooms: roomRoster };
      env.backfillFreshnessAt.set(owner, fresh);
      headsChecked = true;
      const headUpdates: { roomId: string; lastSeq: string }[] = [];
      for (const r of roomRoster.values())
        if (r.lastSeq) headUpdates.push({ roomId: r.roomId, lastSeq: r.lastSeq });
      if (headUpdates.length)
        await storeControl('update-heads', owner, { heads: headUpdates }, job).catch(() => {});
    }

    // Also include any knownConversations not yet in fresh (e.g. cached before reload).
    const allRooms = new Map(fresh!.rooms);
    for (const [id, rec] of env.knownConversations)
      if (!allRooms.has(id))
        allRooms.set(id, {
          roomId: id,
          lastSeq: rec.lastSeq || '',
          membership: rec.membership || 'join',
          timestamp: rec.timestamp || 0
        });

    // 2. Read persisted coverage snapshot from rcs-chat-v2.
    const covRes = await storeControl('coverage', owner, {}, job);
    const savedRooms = covRes?.rooms || {};

    // Build mutable per-room backfill state (holds NO raw events — only spans, threads, cursors & timestamps).
    const roomStates = new Map<string, BackfillRoomState>();
    for (const [roomId, meta] of allRooms) {
      if (meta.membership === 'leave' || meta.membership === 'ban') continue;
      const cov: PersistedRoomCoverage = savedRooms[roomId] || {};
      const spansByScope = new Map<string, SpanMeta[]>();
      for (const [p, list] of Object.entries(cov.spans || {}))
        spansByScope.set(
          p,
          list.slice().sort((a, b) => a.hi - b.hi)
        );
      const headSeq = Math.max(seqNumOf(meta.lastSeq) ?? -1, cov.headSeen?.s ?? -1);
      const threads = new Map<string, BackfillThreadState>();
      for (const [p, info] of Object.entries(cov.threads || {}))
        threads.set(p, {
          root: info.root,
          count: info.count,
          dirty: Boolean(info.dirty),
          latestTs: info.latestTs || 0,
          rootTs: info.rootTs || 0
        });
      roomStates.set(roomId, {
        roomId,
        timestamp: Math.max(meta.timestamp || 0, cov.latest?.t || 0),
        headSeq: headSeq >= 0 ? headSeq : null,
        spans: spansByScope,
        threads,
        inaccessible: Boolean(cov.inaccessible),
        unknownCount: cov.unknownCount || 0,
        legacyComplete: Boolean(cov.legacyComplete),
        legacyLatestId: cov.latest?.e || '',
        headCursor: null,
        dateOrderUnsafe: false,
        activeScopes: 0,
        queuedScopes: new Set()
      });
    }

    const computeMainProgress = (st: BackfillRoomState, start: number): BackfillProgressInfo => {
      if (st.inaccessible) return { done: true, frontier: 0 };
      const mainSpans = st.spans.get('') || [];
      const top = mainSpans.length ? mainSpans[mainSpans.length - 1] : null;
      const needsHead = Boolean(!top || (st.headSeq !== null && top.hi < st.headSeq));
      const mainBelowStart = Boolean(
        !st.dateOrderUnsafe && !needsHead && Number.isFinite(start) && top!.tLo > 0 && top!.tLo < start
      );
      const roomBeforeStart = Boolean(
        !st.dateOrderUnsafe && Number.isFinite(start) && !top && st.timestamp > 0 && st.timestamp < start
      );
      const done = Boolean(
        (!needsHead && (top!.bottom || top!.lo === 0)) || mainBelowStart || roomBeforeStart
      );
      if (done) return { done: true, frontier: 0 };
      // Empty or undated rooms (timestamp === 0 after timeline-enabled /rooms scan) go to the bottom of the heap (1),
      // never Date.now(), so they do not pin the global watermark in the future and block certified-watermark early stop.
      const frontier = st.dateOrderUnsafe
        ? st.timestamp || Date.now()
        : !needsHead && top && top.tLo > 0
          ? top.tLo
          : st.timestamp || 1;
      const cursor = needsHead ? st.headCursor : top!.lo - 1;
      return { done: false, frontier, needsHead, cursor, top };
    };

    const computeThreadProgress = (
      st: BackfillRoomState,
      p: string,
      info: Partial<BackfillThreadState>,
      start: number
    ): BackfillProgressInfo => {
      if (st.inaccessible) return { done: true, frontier: 0 };
      if (!st.dateOrderUnsafe && Number.isFinite(start) && info.latestTs! > 0 && info.latestTs! < start)
        return { done: true, frontier: 0 };
      const tspans = st.spans.get(p) || [];
      const ttop = tspans.length ? tspans[tspans.length - 1] : null;
      const tNeedsHead = !ttop || info.dirty;
      const tBelowStart = Boolean(
        !st.dateOrderUnsafe && !tNeedsHead && Number.isFinite(start) && ttop!.tLo > 0 && ttop!.tLo < start
      );
      const done = Boolean((ttop && (ttop.bottom || ttop.lo === 0) && !info.dirty) || tBelowStart);
      if (done) return { done: true, frontier: 0 };
      const frontier = st.dateOrderUnsafe
        ? st.timestamp || Date.now()
        : !tNeedsHead && ttop && ttop.tLo > 0
          ? ttop.tLo
          : info.latestTs || Math.max(info.rootTs || 0, st.timestamp || 0) || 1;
      return {
        done: false,
        frontier,
        needsHead: tNeedsHead,
        cursor: tNeedsHead ? null : ttop!.lo - 1,
        top: ttop
      };
    };

    interface PlanState {
      heap: MaxHeap<BackfillHeapItem>;
      totalRooms: number;
      searchedRooms: number;
      inaccessibleCount: number;
      unreadableCount: number;
    }
    const buildPlanState = (): PlanState => {
      const plan = job.plan!;
      const excluded = plan.excludeRoomIds?.length ? new Set(plan.excludeRoomIds) : null;
      const baseIds = plan.roomIds ? plan.roomIds.filter((id) => roomStates.has(id)) : [...roomStates.keys()];
      const scopeIds = excluded ? baseIds.filter((id) => !excluded.has(id)) : baseIds;
      const heap = new MaxHeap<BackfillHeapItem>((entry) => entry.frontier);
      let totalRooms = scopeIds.length,
        searchedRooms = 0,
        inaccessibleCount = 0,
        unreadableCount = 0;
      for (const id of scopeIds) {
        const st = roomStates.get(id)!;
        st.activeScopes = 0;
        st.queuedScopes = new Set();
        if (st.inaccessible) {
          inaccessibleCount++;
          continue;
        }
        if (st.unknownCount > 0) unreadableCount++;
        const mainProg = computeMainProgress(st, plan.start);
        if (!mainProg.done) {
          st.activeScopes++;
          st.queuedScopes.add('');
          heap.push({ st, parent: '', frontier: mainProg.frontier });
        }
        for (const [p, info] of st.threads) {
          const tProg = computeThreadProgress(st, p, info, plan.start);
          if (!tProg.done) {
            st.activeScopes++;
            st.queuedScopes.add(p);
            heap.push({ st, parent: p, frontier: tProg.frontier });
          }
        }
        if (st.activeScopes === 0) searchedRooms++;
      }
      return { heap, totalRooms, searchedRooms, inaccessibleCount, unreadableCount };
    };

    const SKEW_MS = 60000;
    const checkCertifiedTarget = async () => {
      const target = job.plan!.targetMatches;
      if (!(target > 0) || !job.plan!.queryCriteria || !state.heap.size) return null;
      const watermark = state.heap.peek()?.frontier || 0;
      if (!(watermark > 0)) return null;
      if (eventsSinceFlush > 0 && env.cacheConsumerReady) {
        await flushNativeCache(job as { owner: string }, () => check(job));
        eventsSinceFlush = 0;
        bytesSinceFlush = 0;
      }
      const res = await storeControl(
        'search-count',
        owner,
        { ...job.plan!.queryCriteria, minTimeExclusive: watermark + SKEW_MS, stopAt: target },
        job
      ).catch(() => null);
      if (res && res.certified! >= target) {
        return {
          state: 'paused',
          reason: 'target',
          watermark,
          certifiedCount: res.certified,
          searchedRooms: state.searchedRooms,
          totalRooms: state.totalRooms,
          inaccessibleCount: state.inaccessibleCount,
          unreadableCount: state.unreadableCount,
          requestsUsed
        };
      }
      return null;
    };

    let state = buildPlanState();
    const emitStatus = (status: string, extra: Record<string, unknown> = {}) => {
      const watermark = state.heap.peek()?.frontier || 0;
      emit(job.request, {
        progress: {
          state: status,
          watermark,
          searchedRooms: state.searchedRooms,
          totalRooms: state.totalRooms,
          inaccessibleCount: state.inaccessibleCount,
          unreadableCount: state.unreadableCount,
          requestsUsed,
          ...extra
        }
      });
    };

    // Fast path: if local cache already holds >= targetMatches strictly above watermark + skew, pause with 0 /events requests!
    const alreadyCertified = await checkCertifiedTarget();
    if (alreadyCertified) return alreadyCertified;

    emitStatus('running');
    let pagesSinceCheck = 0,
      nextCheckAt = 1;

    while (state.heap.size > 0) {
      check(job);
      if (job.retargeted) {
        job.retargeted = false;
        if (job.plan.queryCriteria) job.plan.queryCriteria = cleanCriteria(job.plan.queryCriteria);
        state = buildPlanState();
        pagesSinceCheck = 0;
        nextCheckAt = 1;
        const cert = await checkCertifiedTarget();
        if (cert) return cert;
        emitStatus('running');
        if (!state.heap.size) break;
      }
      if (requestsUsed >= job.plan.maxRequests || Date.now() - startedAt >= job.plan.maxMs) {
        if (eventsSinceFlush > 0 && env.cacheConsumerReady) {
          await flushNativeCache(job as { owner: string }, () => check(job));
          eventsSinceFlush = 0;
          bytesSinceFlush = 0;
        }
        const watermark = state.heap.peek()?.frontier || 0;
        return {
          state: 'paused',
          reason: 'budget',
          watermark,
          searchedRooms: state.searchedRooms,
          totalRooms: state.totalRooms,
          inaccessibleCount: state.inaccessibleCount,
          unreadableCount: state.unreadableCount,
          requestsUsed
        };
      }

      const item = state.heap.pop()!;
      const { st, parent } = item;
      st.queuedScopes.delete(parent);
      st.activeScopes = Math.max(0, st.activeScopes - 1);
      if (st.inaccessible) continue;
      const prog = parent
        ? computeThreadProgress(st, parent, st.threads.get(parent) || {}, job.plan.start)
        : computeMainProgress(st, job.plan.start);
      if (prog.done) {
        if (st.activeScopes === 0) state.searchedRooms++;
        continue;
      }

      const params: Record<string, unknown> = { dir: 'b', before: 100, include: 'timeline' };
      if (parent) params.parent = parent;
      if (prog.cursor !== null && prog.cursor! >= 0) params.seq = String(prog.cursor);

      let data: { events?: MatrixRawEvent[] };
      try {
        requestsUsed++;
        data = await retryRead(
          () =>
            ctx.client.http.authedRequest<{ events?: MatrixRawEvent[] }>(
              'GET',
              '/rooms/' + encodeURIComponent(st.roomId) + '/events',
              params
            ),
          job
        );
      } catch (error) {
        const httpStatus = Number(
          (error as BridgeProblemError)?.httpStatus ||
            (error as BridgeProblemError)?.status ||
            (error as BridgeProblemError)?.response?.status
        );
        if (httpStatus === 403 || httpStatus === 404) {
          if (!st.inaccessible) {
            st.inaccessible = true;
            state.inaccessibleCount++;
          }
          await storeControl(
            'mark-inaccessible',
            owner,
            { roomId: st.roomId, status: httpStatus },
            job
          ).catch(() => {});
          emitStatus('running');
          continue;
        }
        if ((error as Error)?.name === 'AbortError') throw error;
        // Repeated 5xx or connection failure: pause cleanly preserving persisted spans.
        if (eventsSinceFlush > 0 && env.cacheConsumerReady)
          await flushNativeCache(job as { owner: string }, () => check(job)).catch(() => {});
        const watermark = Math.max(item.frontier || 0, state.heap.peek()?.frontier || 0);
        return {
          state: 'paused',
          reason: 'error',
          error: (error as BridgeProblemError).rcsMessage || (error as Error).message,
          watermark,
          searchedRooms: state.searchedRooms,
          totalRooms: state.totalRooms,
          inaccessibleCount: state.inaccessibleCount,
          unreadableCount: state.unreadableCount,
          requestsUsed
        };
      }

      check(job);
      const events = Array.isArray(data?.events) ? data.events : [];
      rememberMembers(events as RawStateEvent[], ctx);
      const values = events.map(sequence).filter((v): v is number => v !== null);
      // Check for unknown event types & newly discovered/updated threads.
      const hadUnknown = st.unknownCount > 0;
      let pageUnknown = 0;
      const touchedThreads: string[] = [];
      for (const ev of events) {
        if (
          ev?.event_id &&
          !ev.event_id.startsWith('~') &&
          ev.type &&
          ev.state_key === undefined &&
          ![
            'm.room.message',
            'm.sticker',
            'm.room.redaction',
            'm.room.create',
            'm.room.member',
            'm.room.join_rules',
            'm.room.power_levels',
            'm.room.history_visibility',
            'm.room.name',
            'm.room.topic',
            'm.room.avatar',
            'm.room.canonical_alias',
            'm.room.tombstone',
            'm.room.pinned_events',
            'm.room.encryption',
            'm.room.guest_access',
            'm.room.server_acl',
            'm.room.third_party_invite',
            'm.reaction',
            'm.receipt',
            'm.typing',
            'm.fully_read',
            'm.call.invite',
            'm.call.answer',
            'm.call.hangup',
            'm.call.candidates',
            'com.reddit.chat.type',
            'com.reddit.chat.settings',
            'com.reddit.chat.pinned',
            'com.reddit.chat.read_receipt',
            'com.reddit.room.settings'
          ].includes(ev.type)
        ) {
          st.unknownCount++;
          pageUnknown++;
        }
        const tMeta = ev?.unsigned?.['m.relations']?.['m.thread'];
        const tCount = tMeta?.count;
        if (tCount! > 0 && ev.seq_id !== undefined) {
          const tp = String(ev.seq_id);
          const prevT = st.threads.get(tp);
          const latestTs = Math.max(
            Number.isFinite(tMeta?.latest_event?.origin_server_ts)
              ? tMeta!.latest_event!.origin_server_ts!
              : 0,
            prevT?.latestTs || 0
          );
          const rootTs =
            (Number.isFinite(ev.origin_server_ts) ? ev.origin_server_ts! : 0) || prevT?.rootTs || 0;
          if (!prevT || prevT.count !== tCount || latestTs > (prevT.latestTs || 0)) {
            st.threads.set(tp, {
              root: ev.event_id,
              count: tCount!,
              dirty: !prevT || prevT.count !== tCount ? true : Boolean(prevT.dirty),
              latestTs,
              rootTs
            });
            touchedThreads.push(tp);
          }
        }
      }
      if (!hadUnknown && st.unknownCount > 0) state.unreadableCount++;
      const oldest = values.length ? Math.min(...values) : 0;
      const newest = values.length ? Math.max(...values) : prog.cursor !== null ? prog.cursor! : 0;
      const reqHi =
        prog.cursor !== null
          ? prog.cursor!
          : !parent && prog.needsHead && st.headSeq !== null
            ? Math.max(newest, st.headSeq)
            : newest;
      const msgDated = events.filter(
        (e) =>
          ['m.room.message', 'm.sticker'].includes(e.type) &&
          Number.isFinite(e.origin_server_ts) &&
          e.origin_server_ts! > 0
      );
      const datedEvs = (
        msgDated.length
          ? msgDated
          : events.filter((e) => Number.isFinite(e.origin_server_ts) && e.origin_server_ts! > 0)
      )
        .slice()
        .sort((a, b) => (sequence(a) ?? 0) - (sequence(b) ?? 0));
      const tLo = datedEvs.length ? Math.min(...datedEvs.map((e) => e.origin_server_ts!)) : 0;
      const tHi = datedEvs.length ? Math.max(...datedEvs.map((e) => e.origin_server_ts!)) : 0;
      // Detect both intra-page and inter-page non-monotonic timestamps so we never stop early or over-certify an out-of-order room.
      if (!parent) {
        for (let i = 1; i < datedEvs.length; i++)
          if (datedEvs[i].origin_server_ts! + SKEW_MS < datedEvs[i - 1].origin_server_ts!) {
            st.dateOrderUnsafe = true;
            break;
          }
        if (!prog.needsHead && prog.top && prog.top.tLo > 0 && tHi > prog.top.tLo + SKEW_MS)
          st.dateOrderUnsafe = true;
      }
      const overlapLegacy = Boolean(
        !parent &&
          st.legacyComplete &&
          st.legacyLatestId &&
          events.some((e) => e.event_id === st.legacyLatestId)
      );
      const touchesTop = Boolean(prog.top && (!events.length || oldest <= prog.top.hi + 1));
      const hasCreate = !parent && events.some((e) => e?.type === 'm.room.create');
      const bottom = Boolean(
        !events.length || oldest === 0 || hasCreate || (touchesTop && prog.top!.bottom) || overlapLegacy
      );

      const spanMeta: SpanMeta = {
        p: parent,
        lo: overlapLegacy ? 0 : touchesTop ? Math.min(oldest, prog.top!.lo) : oldest,
        hi: Math.max(reqHi, newest),
        tLo,
        tHi,
        bottom,
        src: 'backfill',
        ...(overlapLegacy ? { overlapLegacy: true } : {}),
        ...(pageUnknown ? { unknownDelta: pageUnknown } : {})
      };
      const sent = publishCache(ctx, st.roomId, events, 'backfill', undefined, [], spanMeta);
      if (sent) {
        eventsSinceFlush += Math.max(1, sent.events);
        bytesSinceFlush += sent.bytes;
      }

      // Update local room span state.
      st.spans.set(parent, mergeLocalSpan(st.spans.get(parent) || [], spanMeta));
      if (overlapLegacy) st.legacyComplete = false;
      if (!parent) {
        if (prog.needsHead && !touchesTop && !bottom && oldest > 0) st.headCursor = oldest - 1;
        else st.headCursor = null;
        if (st.headSeq === null || newest > st.headSeq) st.headSeq = newest;
      } else if (st.threads.has(parent) && (prog.cursor === null || bottom)) {
        st.threads.set(parent, { ...st.threads.get(parent)!, dirty: false });
      }

      // Backpressure: flush to worker every 200 events or 512 KB so page memory stays flat.
      if (env.cacheConsumerReady && (eventsSinceFlush >= 200 || bytesSinceFlush >= 512 * 1024)) {
        await flushNativeCache(job as { owner: string }, () => check(job));
        eventsSinceFlush = 0;
        bytesSinceFlush = 0;
      }

      if (job.retargeted) {
        job.retargeted = false;
        if (job.plan.queryCriteria) job.plan.queryCriteria = cleanCriteria(job.plan.queryCriteria);
        state = buildPlanState();
        pagesSinceCheck = 0;
        nextCheckAt = 1;
      } else {
        // Queue any newly discovered/dirty threads directly into the watermark heap.
        for (const tp of touchedThreads) {
          if (st.queuedScopes.has(tp)) continue;
          const tProg = computeThreadProgress(st, tp, st.threads.get(tp)!, job.plan.start);
          if (!tProg.done) {
            st.activeScopes++;
            st.queuedScopes.add(tp);
            state.heap.push({ st, parent: tp, frontier: tProg.frontier });
          }
        }
        const nextProg = parent
          ? computeThreadProgress(st, parent, st.threads.get(parent) || {}, job.plan.start)
          : computeMainProgress(st, job.plan.start);
        if (!nextProg.done) {
          st.activeScopes++;
          st.queuedScopes.add(parent);
          state.heap.push({ st, parent, frontier: nextProg.frontier });
        }
        if (st.activeScopes === 0) state.searchedRooms++;
      }

      pagesSinceCheck++;
      if (job.plan.targetMatches > 0 && pagesSinceCheck >= nextCheckAt) {
        pagesSinceCheck = 0;
        nextCheckAt = Math.min(6, nextCheckAt === 1 && requestsUsed < 3 ? 1 : nextCheckAt * 2);
        const cert = await checkCertifiedTarget();
        if (cert) return cert;
      }
      emitStatus('running');
    }

    if (eventsSinceFlush > 0 && env.cacheConsumerReady)
      await flushNativeCache(job as { owner: string }, () => check(job));
    const partial = state.inaccessibleCount > 0 || state.unreadableCount > 0 || !headsChecked;
    const finalState = partial ? 'partial' : Number.isFinite(job.plan.start) ? 'window-complete' : 'complete';
    return {
      state: finalState,
      watermark: 0,
      searchedRooms: state.searchedRooms,
      totalRooms: state.totalRooms,
      inaccessibleCount: state.inaccessibleCount,
      unreadableCount: state.unreadableCount,
      requestsUsed
    };
  } finally {
    clearInterval(leaseTimer!);
    await releaseBackfillLease(job);
  }
}
