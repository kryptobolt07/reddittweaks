/* Native timeline events folded into the retained history store. */
import { env } from './state';
import { seqNumOf } from './backfill';
import { publishCache } from './cache-events';
import { checkHeldRooms, owned, signalDirectory } from './directory';
import { projectHistory, sequence } from './history';
import { publishIdentityChanges, rememberMembers } from './identity';
import type {
  BridgeContext,
  HistoryRoomState,
  MatrixEventLike,
  MatrixEventWrapper,
  MatrixRawEvent
} from './types';

export function nativeHistoryEvent(value: MatrixEventLike, roomId?: string) {
  const event = (value as MatrixEventWrapper)?.event || (value as MatrixRawEvent);
  const id = event?.room_id || (value as MatrixEventWrapper)?.getRoomId?.() || roomId;
  if (
    !id ||
    typeof event?.event_id !== 'string' ||
    !event.event_id ||
    event.event_id.startsWith('~') ||
    !env.watchedClient
  )
    return;
  const type = event.type;
  const isMessage = type === 'm.room.message' || type === 'm.sticker' || type === 'm.room.redaction';
  const isMember = type === 'm.room.member';
  const owner = env.watchedClient.getUserId();
  if (owner !== env.watchedOwner) return;
  const freshEntry = env.backfillFreshnessAt.get(owner);
  let interested = false;
  for (const job of env.running.values()) {
    if (!job.cancelled && job.request?.method === 'history' && job.request.roomId === id) {
      interested = true;
      break;
    }
  }
  const room = env.histories.get(owner, id, interested) as HistoryRoomState | undefined;
  if (!isMessage && !isMember && !room && !freshEntry) return;
  const raw: MatrixRawEvent = event.room_id === id ? event : { ...event, room_id: id };
  const ctx: BridgeContext = { client: env.watchedClient };
  if (!owned(ctx, id, [raw])) {
    checkHeldRooms(env.nativeCapture);
    return;
  }
  if (isMember) {
    rememberMembers([raw], ctx);
    publishIdentityChanges(ctx, new Set([raw.state_key!]));
    signalDirectory('RoomState.events', { roomId: id, event: raw });
  }
  const changed = room ? env.histories.accept(room, raw) : [];
  const dirty = room?.dirtyThreads.size! > 0 || raw.unsigned?.['m.relations']?.['m.thread']?.count! > 0;
  if (freshEntry && id) {
    const prev = freshEntry.rooms.get(id),
      seqVal = sequence(raw),
      prevSeq = seqNumOf(prev?.lastSeq);
    const nextTs = Math.max(
      prev?.timestamp || 0,
      Number.isFinite(raw.origin_server_ts) ? raw.origin_server_ts! : 0
    );
    const nextSeq =
      seqVal !== null && (prevSeq === null || seqVal > prevSeq) ? String(raw.seq_id) : prev?.lastSeq || '';
    if (!prev || nextTs > prev.timestamp || nextSeq !== prev.lastSeq) {
      freshEntry.rooms.set(id, {
        roomId: id,
        lastSeq: nextSeq,
        membership: prev?.membership || 'join',
        timestamp: nextTs
      });
    }
  }
  if (isMessage || dirty)
    publishCache(
      ctx,
      id,
      isMessage ? [raw] : [],
      'native',
      dirty ? { complete: false, dateComplete: false } : undefined
    );
  if (!room) return;
  document.dispatchEvent(
    new CustomEvent('rcs-history-changed', {
      detail: JSON.stringify({
        owner,
        roomId: room.roomId,
        records: projectHistory(room, ctx, changed),
        redacted: [...room.removed],
        complete: room.complete,
        dateInvalidated: room.dirtyThreads.size > 0
      })
    })
  );
}
