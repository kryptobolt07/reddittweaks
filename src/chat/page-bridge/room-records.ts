/* Room state, directory records and conversation/activity listings. */
import { env } from './state';
import { publishCache } from './cache-events';
import { owned, retryRead } from './directory';
import {
  identityCache,
  identityRecord,
  listOf,
  profileCache,
  profiles,
  rememberMembers,
  resolvedIdentity,
  retainedUsername,
  safeImage
} from './identity';
import { check, emit, problem } from './protocol';
import type {
  ActivityScan,
  BridgeContext,
  BridgeJob,
  BridgeProblemError,
  BridgeRequest,
  ConversationRecord,
  DirectoryScan,
  FreshRoomMeta,
  MatrixRawEvent,
  MatrixRoom,
  ProfileEntry,
  RawRoom,
  RawStateEvent
} from './types';

const roomStateCaches = new Map<string, Map<string, { promise: Promise<RawStateEvent[]>; time: number }>>();
export function unreadCount(room: MatrixRoom | null | undefined, raw: RawRoom = {} as RawRoom) {
  let count: number | undefined;
  try {
    count = room?.getUnreadNotificationCount?.('total');
  } catch {}
  count ??= raw.unread_notifications?.notification_count;
  return Number.isFinite(count) && count! >= 0 ? count : undefined;
}
export function stateOf(room: RawRoom) {
  return mergeState(listOf(room.invite_state), listOf(room.state));
}
export function mergeState(...groups: RawStateEvent[][]): RawStateEvent[] {
  const events = new Map<string, RawStateEvent>();
  for (const group of groups)
    for (const event of group) {
      const key = `${event.type}\u0000${event.state_key || ''}`,
        before = events.get(key);
      if (
        !before?.origin_server_ts ||
        !event.origin_server_ts ||
        event.origin_server_ts >= before.origin_server_ts
      )
        events.set(key, event);
    }
  return [...events.values()];
}
export function cachedRoom(native: MatrixRoom): RawRoom {
  const state: RawStateEvent[] = [];
  for (const type of ['com.reddit.chat.type', 'm.room.name', 'm.room.avatar']) {
    const event = native.getStateEvents?.(type, '') || native.currentState?.getStateEvents?.(type, '');
    if (event?.getContent)
      state.push({ type, state_key: '', content: event.getContent(), origin_server_ts: event.getTs?.() });
  }
  for (const member of native.getMembers?.() || []) {
    const event = member.events?.member;
    state.push({
      type: 'm.room.member',
      state_key: member.userId,
      sender: event?.getSender?.(),
      origin_server_ts: event?.getTs?.(),
      unsigned: event?.getUnsigned?.(),
      content: event?.getContent?.() || {
        membership: member.membership || 'join',
        displayname: member.rawDisplayName || member.name,
        avatar_url: member.getMxcAvatarUrl?.()
      }
    });
  }
  return {
    room_id: native.roomId,
    state,
    ...(unreadCount(native) !== undefined
      ? { unread_notifications: { notification_count: unreadCount(native) } }
      : {}),
    membership: native.getMyMembership?.() || '',
    summary: { 'm.heroes': native.summaryHeroes || [] },
    nativeName: native.name,
    timestamp: native.getLastActiveTimestamp?.() || 0
  };
}
export function participantIds(raw: RawRoom, direct: Map<string, string[]>, own: string): string[] {
  const type = stateOf(raw).find((event) => event.type === 'com.reddit.chat.type')?.content;
  return [
    ...new Set([
      ...(direct.get(raw.room_id) || []),
      ...(type?.participants || []),
      ...(raw.summary?.['m.heroes'] || []),
      ...stateOf(raw)
        .filter(
          (event) => event.type === 'm.room.member' && ['join', 'invite'].includes(event.content?.membership!)
        )
        .map((event) => event.state_key!)
    ])
  ].filter((id) => typeof id === 'string' && id !== own);
}
const directoryScans = new Map<string, DirectoryScan>();
export async function retainedRoomState(
  ctx: BridgeContext,
  job: BridgeJob,
  roomId: string,
  expectedIds: string[] = []
) {
  const owner = ctx.client.getUserId();
  if (!roomStateCaches.has(owner)) roomStateCaches.set(owner, new Map());
  const cache = roomStateCaches.get(owner)!;
  let entry = cache.get(roomId);
  if (!entry || Date.now() - entry.time > 3600000) {
    // Reading state does not register a peek or add the room to Reddit's model.
    const promise = (async () => {
      let members: RawStateEvent[] = [];
      try {
        const data = await retryRead(
          () =>
            ctx.client.http.authedRequest<{ chunk?: RawStateEvent[] }>(
              'GET',
              '/rooms/' + encodeURIComponent(roomId) + '/members'
            ),
          job
        );
        if (!Array.isArray(data.chunk))
          throw problem('Reddit did not return participant metadata for this conversation.');
        members = data.chunk;
        rememberMembers(members, ctx);
      } catch (error) {
        if (
          (error as BridgeProblemError).httpStatus !== 403 &&
          (error as BridgeProblemError).httpStatus !== 404
        )
          throw error;
      }
      if (expectedIds.length && expectedIds.every((id) => identityCache(ctx).get(id)?.name)) return members;
      const data = await retryRead(
        () =>
          ctx.client.http.authedRequest<{ state?: RawStateEvent[] }>(
            'GET',
            '/rooms/' + encodeURIComponent(roomId) + '/events',
            {
              before: 1,
              include: 'timeline,state'
            }
          ),
        job
      );
      if (!Array.isArray(data.state))
        throw problem('Reddit did not return participant metadata for this conversation.');
      rememberMembers(data.state, ctx);
      return mergeState(members, data.state);
    })().catch((error) => {
      cache.delete(roomId);
      throw error;
    });
    entry = { promise, time: Date.now() };
    cache.set(roomId, entry);
  }
  const state = await entry.promise;
  check(job);
  return state;
}
export function roomKind(raw: RawRoom, direct: Map<string, string[]>, own: string) {
  const kind = stateOf(raw).find((event) => event.type === 'com.reddit.chat.type')?.content?.type;
  return (
    kind || (direct.has(raw.room_id) || participantIds(raw, direct, own).length === 1 ? 'direct' : 'group')
  );
}
export function directoryRecords(
  rooms: Map<string, RawRoom>,
  direct: Map<string, string[]>,
  people: Map<string, ProfileEntry>,
  ctx: BridgeContext
): ConversationRecord[] {
  const own = ctx.client.getUserId();
  return [...rooms.values()]
    .map((raw) => {
      const state = stateOf(raw),
        value = (type: string) => state.find((event) => event.type === type)?.content;
      const participants = participantIds(raw, direct, own),
        type = roomKind(raw, direct, own);
      const directRoom = ['direct', 'reddit_titled_direct'].includes(type);
      const person = resolvedIdentity(participants[0], people.get(participants[0]), ctx);
      const saved = env.knownConversations.get(raw.room_id);
      const native = ctx.client.getRoom?.(raw.room_id);
      const nativeName = [native?.name, raw.nativeName].find((name) => name && name !== 'Empty room') || '';
      const savedName = saved?.name && saved.name !== 'Empty room' ? saved.name : '';
      const name =
        value('m.room.name')?.name ||
        (directRoom
          ? person.name || savedName || nativeName || 'Username unavailable'
          : nativeName ||
            savedName ||
            (raw.pendingInvite ? 'Chat request' : type === 'reddit_modmail' ? 'Modmail' : 'Group chat'));
      const avatar = directRoom
        ? person.avatar || saved?.avatar || ''
        : safeImage(value('m.room.avatar')?.url, ctx.client);
      const membership =
        state.find((event) => event.type === 'm.room.member' && event.state_key === own)?.content
          ?.membership ||
        raw.membership ||
        native?.getMyMembership?.() ||
        saved?.membership ||
        '';
      return {
        id: raw.room_id,
        name,
        avatar,
        type,
        membership,
        ...(unreadCount(native, raw) !== undefined ? { unreadCount: unreadCount(native, raw) } : {}),
        hidden: Boolean(
          native?.getAccountData?.('com.reddit.hidden_chat')?.getContent?.()?.hidden || saved?.hidden
        ),
        historicalName: directRoom && person.historical,
        accountUnavailable: directRoom && person.unavailable,
        accountState: directRoom && person.unavailable ? person.accountState : '',
        aliases: participants.flatMap((id) => resolvedIdentity(id, people.get(id), ctx).aliases),
        participantIds: participants,
        participants: participants
          .map((id) => resolvedIdentity(id, people.get(id), ctx).name)
          .filter(Boolean),
        identities: participants.map((id) => identityRecord(id, people.get(id), ctx)),
        status: raw.pendingInvite
          ? 'invite-pending'
          : raw.participantAccessDenied
            ? 'participants-unavailable'
            : '',
        identityPending:
          type !== 'reddit_modmail' &&
          (Boolean(raw.participantAccessDenied || raw.pendingInvite) ||
            participants.some((id) => {
              const person = resolvedIdentity(id, people.get(id), ctx),
                retained = identityCache(ctx).get(id);
              return (
                !person.name || (person.unavailable && !person.historical && !retained?.recoveryCheckedAt)
              );
            })),
        timestamp: Math.max(raw.timestamp || 0, saved?.timestamp || 0, latestMessageTime(raw)),
        lastSeq: String(raw.last_seq_id ?? saved?.lastSeq ?? ''),
        href: '/room/' + encodeURIComponent(raw.room_id)
      };
    })
    .sort((a, b) => b.timestamp - a.timestamp);
}
export function latestMessageTime(raw: RawRoom) {
  const events = listOf(raw.chunk || raw.timeline) as MatrixRawEvent[];
  return Math.max(
    0,
    ...events
      .filter((e) => ['m.room.message', 'm.sticker'].includes(e.type))
      .map((e) => e.origin_server_ts || 0)
  );
}
const activityScans = new Map<string, ActivityScan>();
export async function activity(ctx: BridgeContext, job: BridgeJob, request: BridgeRequest) {
  const own = ctx.client.getUserId();
  let scan = activityScans.get(own);
  if (!scan) {
    scan = {
      cursor: typeof request.activityCursor === 'string' ? request.activityCursor : null,
      seen: new Set(),
      records: new Map(),
      finished: false
    };
    activityScans.set(own, scan);
  }
  while (!scan.finished) {
    const options: Record<string, unknown> = { page_size: 200, include: { timeline: true } };
    if (scan.cursor) options.next_batch = scan.cursor;
    const data = await retryRead(() => ctx.client.getRoomList!(options), job);
    check(job);
    if (!Array.isArray(data.rooms))
      throw problem('Reddit did not return conversation activity. Please retry.');
    for (const raw of data.rooms) {
      rememberMembers(stateOf(raw), ctx);
      publishCache(ctx, raw.room_id, listOf(raw.chunk || raw.timeline), 'directory');
      const saved = env.knownConversations.get(raw.room_id);
      if (!saved) continue;
      const timestamp = Math.max(saved.timestamp || 0, latestMessageTime(raw));
      scan.records.set(raw.room_id, {
        ...saved,
        timestamp,
        ...(raw.last_seq_id != null ? { lastSeq: String(raw.last_seq_id) } : {})
      });
    }
    const next = data.next_batch;
    if (
      next &&
      (typeof next !== 'string' || scan.seen.has(next) || next === scan.cursor || !data.rooms.length)
    )
      throw problem('Reddit activity pagination stopped advancing.');
    scan.cursor = next || null;
    scan.finished = !next;
    if (next) scan.seen.add(next);
    emit(request, {
      progress: {
        records: [...scan.records.values()],
        loaded: scan.records.size,
        label: 'Loading last conversation dates…',
        activityCursor: scan.cursor,
        activityComplete: scan.finished
      }
    });
  }
  for (const record of scan.records.values()) env.knownConversations.set(record.id, record);
  return [...scan.records.values()];
}
export async function conversations(ctx: BridgeContext, job: BridgeJob, request: BridgeRequest) {
  const own = ctx.client.getUserId(),
    delta = Array.isArray(request.knownIds),
    rooms = new Map<string, RawRoom>(),
    direct = new Map<string, string[]>();
  const directMap = ctx.client.getAccountData?.('m.direct')?.getContent() || {};
  for (const [user, ids] of Object.entries(directMap))
    if (Array.isArray(ids))
      for (const id of ids) {
        if (!direct.has(id)) direct.set(id, []);
        direct.get(id)!.push(user);
      }
  for (const native of ctx.client.getRooms?.() || [])
    if (native.roomId && owned(ctx, native.roomId)) {
      const raw = cachedRoom(native);
      rememberMembers(stateOf(raw), ctx);
      rooms.set(native.roomId, raw);
    }
  if (delta) {
    const changed = new Set(request.changedIds || []);
    for (const id of request.knownIds!) if (!changed.has(id)) rooms.delete(id);
    for (const id of changed)
      if (!rooms.has(id)) {
        const saved = env.knownConversations.get(id);
        if (!saved) continue;
        rooms.set(
          id,
          env.knownRoomStates.get(id) || {
            room_id: id,
            state: [
              {
                type: 'com.reddit.chat.type',
                content: {
                  type: saved.type || 'direct',
                  participants: [own, ...(saved.participantIds || [])]
                }
              }
            ]
          }
        );
      }
    for (const [id, people] of direct)
      if (!request.knownIds!.includes(id) && !rooms.has(id) && owned(ctx, id))
        rooms.set(id, { room_id: id, state: [] });
  } else {
    job.stage = 'conversation directory';
    let scan = directoryScans.get(own);
    if (request.restart || !scan || Date.now() - scan.startedAt > 300000) {
      const cursor =
        !request.restart && typeof request.directoryCursor === 'string' ? request.directoryCursor : null;
      const saved: [string, RawRoom][] = cursor
        ? [...env.knownConversations.values()].map((r) => [
            r.id,
            {
              room_id: r.id,
              timestamp: r.timestamp,
              state: [
                {
                  type: 'com.reddit.chat.type',
                  content: { type: r.type, participants: [own, ...r.participantIds] }
                }
              ]
            }
          ])
        : [];
      scan = {
        rooms: new Map(saved),
        cursor,
        seenCursors: new Set(),
        finished: false,
        startedAt: Date.now()
      };
      directoryScans.set(own, scan);
    }
    while (!scan.finished) {
      const options: Record<string, unknown> = { page_size: 200, include: { state: true, timeline: true } };
      if (scan.cursor) options.next_batch = scan.cursor;
      const data = await retryRead(() => ctx.client.getRoomList!(options), job);
      check(job);
      if (!Array.isArray(data.rooms))
        throw problem('Reddit returned an unexpected room directory. Search is incomplete.');
      for (const raw of data.rooms) {
        if (typeof raw?.room_id !== 'string')
          throw problem('Reddit returned an invalid conversation ID. Search is incomplete.');
        rememberMembers(stateOf(raw), ctx);
        const metadata: RawRoom = { ...raw, timestamp: latestMessageTime(raw) };
        delete metadata.chunk;
        delete metadata.timeline;
        scan.rooms.set(raw.room_id, metadata);
        publishCache(ctx, raw.room_id, listOf(raw.chunk || raw.timeline), 'directory');
        const existing = rooms.get(raw.room_id);
        rooms.set(raw.room_id, {
          ...existing,
          ...metadata,
          timestamp: Math.max(existing?.timestamp || 0, metadata.timestamp!),
          state: mergeState(stateOf(existing || ({} as RawRoom)), stateOf(raw))
        });
        env.knownRoomStates.set(raw.room_id, metadata);
      }
      const next = data.next_batch;
      if (next !== undefined && next !== null && next !== '' && typeof next !== 'string')
        throw problem('Reddit returned an invalid room cursor. Search is incomplete.');
      if (next && (next === scan.cursor || scan.seenCursors.has(next) || !data.rooms.length))
        throw problem('Reddit room pagination stopped advancing. Search is incomplete.');
      scan.cursor = next || null;
      scan.finished = !next;
      if (next) scan.seenCursors.add(next);
      job.loaded = scan.rooms.size;
      emit(request, {
        progress: {
          loaded: scan.rooms.size,
          label: 'Building your conversation directory…',
          records: directoryRecords(new Map([...scan.rooms, ...rooms]), direct, profileCache(ctx), ctx),
          directoryCursor: scan.cursor,
          discoveryComplete: scan.finished
        }
      });
    }
    // Reuse completed pages after a failed metadata phase, and resume failed pages.
    for (const [id, raw] of scan.rooms) {
      const existing = rooms.get(id);
      rooms.set(id, {
        ...existing,
        ...raw,
        timestamp: Math.max(existing?.timestamp || 0, raw.timestamp || 0),
        state: mergeState(stateOf(existing || ({} as RawRoom)), stateOf(raw))
      });
      env.knownRoomStates.set(id, raw);
    }
    // Seed backfill freshness directly from a complete from-scratch directory scan so the first search avoids repeating /rooms.
    if (scan.finished && !request.directoryCursor) {
      const roster = new Map<string, FreshRoomMeta>();
      for (const [id, raw] of scan.rooms) {
        const saved = env.knownConversations.get(id);
        roster.set(id, {
          roomId: id,
          lastSeq: raw.last_seq_id != null ? String(raw.last_seq_id) : saved?.lastSeq || '',
          membership: raw.membership || saved?.membership || 'join',
          timestamp: Math.max(raw.timestamp || 0, saved?.timestamp || 0)
        });
      }
      env.backfillFreshnessAt.set(own, { at: Date.now(), rooms: roster });
    }
  }
  job.stage = 'conversation participants';
  const unresolved = [...rooms.values()].filter(
    (raw) => roomKind(raw, direct, own) !== 'reddit_modmail' && !participantIds(raw, direct, own).length
  );
  for (const raw of unresolved) {
    // Invitations and departed rooms may deny membership reads even though
    // Reddit includes them in its directory. One such room must not block
    // accessible conversations or discard the already-resolved identities.
    const membership =
      stateOf(raw).find((event) => event.type === 'm.room.member' && event.state_key === own)?.content
        ?.membership || raw.membership;
    if (membership === 'invite') {
      raw.pendingInvite = true;
      continue;
    }
    const saved = env.knownConversations.get(raw.room_id);
    if (
      membership === 'leave' ||
      membership === 'ban' ||
      (saved?.status === 'participants-unavailable' &&
        membership === saved.membership &&
        !request.refreshProfiles &&
        !request.changedIds?.includes(raw.room_id))
    ) {
      raw.participantAccessDenied = true;
      continue;
    }
    try {
      const data = await retryRead(
        () =>
          ctx.client.http.authedRequest<{ chunk?: RawStateEvent[] }>(
            'GET',
            '/rooms/' + encodeURIComponent(raw.room_id) + '/members',
            {
              not_membership: 'leave'
            }
          ),
        job
      );
      if (!Array.isArray(data.chunk))
        throw problem('Reddit did not return conversation participants. Search is incomplete.');
      raw.state = mergeState(stateOf(raw), data.chunk);
      rememberMembers(data.chunk, ctx);
    } catch (error) {
      const status = Number(
        (error as BridgeProblemError).httpStatus ||
          (error as BridgeProblemError).status ||
          (error as BridgeProblemError).response?.status
      );
      if (status !== 403 && status !== 404) throw error;
      check(job);
      raw.participantAccessDenied = true;
    }
  }
  const ids = [...rooms.values()]
    .filter((raw) => roomKind(raw, direct, own) !== 'reddit_modmail')
    .flatMap((raw) => participantIds(raw, direct, own));
  job.stage = 'profiles';
  const observedIds = new Set(
    (request.profileChangedIds || []).flatMap((id) =>
      rooms.has(id) ? participantIds(rooms.get(id)!, direct, own) : []
    )
  );
  const people = await profiles(ids, ctx, job, {
    refresh: Boolean(request.refreshProfiles),
    readNative: observedIds,
    onBatch: (people) =>
      emit(request, {
        progress: {
          loaded: people.size,
          label: 'Loading usernames…',
          records: directoryRecords(rooms, direct, people, ctx)
        }
      })
  });
  job.stage = 'retained participant names';
  for (const raw of rooms.values()) {
    if (roomKind(raw, direct, own) === 'reddit_modmail') continue;
    const missing = participantIds(raw, direct, own).filter((id) => {
      const person = people.get(id),
        retained = identityCache(ctx).get(id);
      return (
        (person?.deleted || !retainedUsername(person?.name)) &&
        !retained?.name &&
        (!retained?.recoveryCheckedAt || Date.now() - retained.recoveryCheckedAt > 3600000)
      );
    });
    if (!missing.length) continue;
    try {
      raw.state = mergeState(stateOf(raw), await retainedRoomState(ctx, job, raw.room_id, missing));
    } catch (error) {
      if (
        (error as BridgeProblemError).httpStatus !== 403 &&
        (error as BridgeProblemError).httpStatus !== 404
      )
        throw error;
    }
    for (const id of missing) {
      const retained = identityCache(ctx).get(id) || { name: '', aliases: [], time: 0 };
      identityCache(ctx).set(id, {
        ...retained,
        recoveryCheckedAt: Date.now(),
        recoveryStatus: retained.name ? 'recovered' : 'unavailable'
      });
    }
  }
  const records = directoryRecords(rooms, direct, people, ctx);
  for (const record of records) env.knownConversations.set(record.id, record);
  return records;
}
