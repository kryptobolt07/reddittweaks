import type {
  DirectoryLike,
  Identity,
  MediaType,
  MessageRecord,
  MsgRow,
  PersonRow,
  RoomResult,
  RoomRow,
  SearchGroup,
  SearchResult,
  StoredSearchParams,
  CountResult
} from './types';
import type { MessageCore, SenderInfo, RankEntry } from './internal-types';
import {
  MEDIA_BITS,
  MEDIA_TYPES,
  emptyMediaCounts,
  bytes,
  foldFast,
  identity,
  mergeIdentity
} from './event-records';
import { request, storedBatchSize } from './storage-helpers';
import type { Store } from '../message-store';

// Keep only the best ranks through the last position on the requested page.
// The worst retained rank stays at the root of the heap.
function keepRank<T>(heap: T[], rank: T, capacity: number, compare: (a: T, b: T) => number) {
  if (heap.length < capacity) {
    let i = heap.length;
    heap.push(rank);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (compare(heap[parent], rank) >= 0) break;
      heap[i] = heap[parent];
      i = parent;
    }
    heap[i] = rank;
    return;
  }
  if (compare(rank, heap[0]) >= 0) return;
  let i = 0;
  while (i * 2 + 1 < heap.length) {
    let child = i * 2 + 1;
    if (child + 1 < heap.length && compare(heap[child + 1], heap[child]) > 0) child++;
    if (compare(rank, heap[child]) >= 0) break;
    heap[i] = heap[child];
    i = child;
  }
  heap[i] = rank;
}

export const storedSearchMethods = {
  async _searchStored(
    this: Store,
    owner: string,
    {
      query,
      roomId,
      roomIds,
      dates,
      from,
      wholeWord,
      sort,
      grouped,
      limit,
      offset,
      minTimeExclusive = -Infinity,
      stopAt = 0,
      countOnly = false
    }: StoredSearchParams,
    directory?: DirectoryLike
  ): Promise<CountResult | SearchResult> {
    const tx = await this.transaction(['accounts', 'rooms', 'msgs', 'people'], 'readonly');
    const acc = await this._getAccount(tx, owner);
    const plan = (RCSCore as unknown as MessageCore).compilePlan(query!, {
      from: from!,
      wholeWord: wholeWord!,
      dates: dates!
    });
    const mediaCounts = emptyMediaCounts(),
      mediaFlags = Object.entries(MEDIA_BITS) as Array<[MediaType, number]>;
    const minimum = Number.isFinite(minTimeExclusive) ? minTimeExclusive : -Infinity;
    // For room searches only read the requested primary-key range. Large
    // global searches keep room metadata and a bounded identity lookup cache.
    const [roomList, selfPerson] = !acc
      ? [[] as RoomRow[], null]
      : await Promise.all([
          roomId
            ? this._getRoomById(tx, acc.a, roomId).then((room) => (room ? [room] : []))
            : this._getAllRooms(tx, acc.a),
          countOnly ? null : this._getPerson(tx, acc.a, owner)
        ]);
    const wanted = roomIds ? new Set(roomIds) : null;
    const roomByOrdinal = new Map(
      roomList.filter((room) => !wanted || wanted.has(room.roomId)).map((room) => [room.n, room])
    );
    const singleCoverage = roomList[0]?.coverage || { complete: false, dateComplete: false };
    const people = new Map<string, PersonRow | undefined>(),
      heap: RankEntry[] = [],
      matchedRooms = new Map<string, { room: RoomRow; total: number; best: RankEntry }>();
    if (selfPerson) people.set(owner, selfPerson);
    const dir = sort === 'oldest' ? 1 : -1;
    const compare = (a: RankEntry, b: RankEntry) =>
      b.score - a.score ||
      dir * (a.time - b.time) ||
      a.roomId.localeCompare(b.roomId) ||
      a.id.localeCompare(b.id);
    let total = 0;
    const scan = async (batch: MsgRow[]) => {
      if (plan.needsSenderIdentity) {
        const missing = new Set<string>();
        for (const msg of batch) if (roomByOrdinal.has(msg.n) && !people.has(msg.u)) missing.add(msg.u);
        await Promise.all(
          [...missing].map(async (id) => people.set(id, await this._getPerson(tx, acc!.a, id)))
        );
      }
      const senders = new Map<string, SenderInfo>();
      for (const msg of batch) {
        const rm = roomByOrdinal.get(msg.n),
          time = msg.t || 0;
        if (
          !rm ||
          !msg.b ||
          msg.e?.startsWith('~') ||
          msg.eb?.startsWith('~') ||
          time <= minimum ||
          time < plan.timeRange.start ||
          time >= plan.timeRange.end
        )
          continue;
        let senderInfo: SenderInfo | null = null;
        if (plan.needsSenderInfo) {
          if (!senders.has(msg.u)) {
            const self = msg.u === owner;
            const person: Partial<Identity> = plan.needsSenderIdentity
              ? mergeIdentity(people.get(msg.u) || {}, {
                  ...(directory?.identities?.[msg.u] || {}),
                  id: msg.u
                })
              : {};
            senders.set(msg.u, {
              self,
              sender: msg.u,
              author: self ? 'You' : person.name || msg.u,
              aliases: person.aliases || []
            });
          }
          senderInfo = senders.get(msg.u)!;
          if ((from === 'me' && !senderInfo.self) || (from === 'them' && senderInfo.self)) continue;
          if (
            plan.anySenders &&
            !plan.anySenders.some((name) =>
              name === 'me'
                ? senderInfo!.self
                : name === 'them'
                  ? !senderInfo!.self
                  : !senderInfo!.self &&
                    ((RCSCore as unknown as MessageCore).matches(senderInfo!.author, name) ||
                      senderInfo!.aliases.some((alias) =>
                        (RCSCore as unknown as MessageCore).matches(alias, name)
                      ))
            )
          )
            continue;
        }
        const folded = foldFast(msg.b),
          flags = msg.f || 0;
        if (
          plan.structured &&
          plan.requiredNeedles.some(
            ({ needle, bounded }) => !(RCSCore as unknown as MessageCore).wordAt(folded, needle, bounded)
          )
        )
          continue;
        if (!countOnly) {
          if (!plan.matchIgnoreMedia(folded, time, flags, senderInfo)) continue;
          for (const [type, mask] of mediaFlags) if (flags & mask) mediaCounts[type]++;
        }
        if (
          (flags & plan.requiredMediaMask) !== plan.requiredMediaMask ||
          !plan.matchFinal(folded, time, flags, senderInfo)
        )
          continue;
        total++;
        if (countOnly) {
          if (stopAt > 0 && total >= stopAt) return false;
          continue;
        }
        const rank: RankEntry = {
          ordinal: msg.n,
          id: msg.e,
          roomId: rm.roomId,
          time,
          score:
            sort === 'relevant'
              ? (RCSCore as unknown as MessageCore).relevanceScore(msg.b, plan.parsed, { wholeWord })
              : 0
        };
        let group = matchedRooms.get(rm.roomId);
        if (!group) matchedRooms.set(rm.roomId, (group = { room: rm, total: 0, best: rank }));
        group.total++;
        if (grouped && compare(rank, group.best) < 0) group.best = rank;
        keepRank(heap, rank, offset! + limit!, compare);
      }
      while (people.size > 1024) people.delete(people.keys().next().value!);
      return true;
    };
    if (acc && roomByOrdinal.size && !plan.invalid && !plan.impossible) {
      if (tx) {
        const ordinal = roomId ? roomList[0].n : 0,
          upper = [acc.a, roomId ? ordinal : Number.MAX_SAFE_INTEGER, '\uffff'];
        const store = tx.objectStore('msgs');
        let lower: [number, number, string] = [acc.a, ordinal, ''],
          open = false;
        while (true) {
          const batch = await request<MsgRow[]>(
            store.getAll(IDBKeyRange.bound(lower, upper, open), storedBatchSize)
          );
          if (!(await scan(batch)) || batch.length < storedBatchSize) break;
          const last = batch.at(-1)!;
          lower = [acc.a, last.n, last.e];
          open = true;
        }
      } else {
        // Only explicit room queries use this path with the memory-only store.
        await scan(await this._getRoomMsgs(tx, acc.a, roomList[0].n));
      }
    }
    if (countOnly) return { certified: total };

    const page = heap.sort(compare).slice(offset, offset! + limit!);
    const raw = await Promise.all(page.map((rank) => this._getMsg(tx, acc!.a, rank.ordinal, rank.id)));
    const missing = new Set(raw.filter((msg) => msg && !people.has(msg.u)).map((msg) => msg!.u));
    await Promise.all([...missing].map(async (id) => people.set(id, await this._getPerson(tx, acc!.a, id))));
    const identityCache = new Map<string, Partial<Identity>>();
    const records = raw.flatMap((msg, i) =>
      msg ? [this._materializeRecord(owner, page[i].roomId, msg, people, directory, identityCache)] : []
    );
    const availableMediaTypes = MEDIA_TYPES.filter((type) => (acc?.mediaTypeCounts?.[type] || 0) > 0);
    const stats = {
      messages: acc?.stats?.messages || 0,
      rooms: acc?.stats?.rooms || 0,
      completeRooms: acc?.stats?.completeRooms || 0,
      approxBytes: acc?.stats?.bytes || 0,
      ...(acc?.stats?.unknownEvents ? { unknownEvents: acc.stats.unknownEvents } : {})
    };
    const coverage = roomId
      ? singleCoverage
      : {
          complete:
            matchedRooms.size > 0 &&
            [...matchedRooms.values()].every((group) => group.room.coverage?.complete),
          unknownRooms: false,
          threadsVerified: false
        };
    const groups: SearchGroup[] = [];
    if (grouped) {
      const byRoom = new Map(
        [...matchedRooms.values()]
          .sort((a, b) => compare(a.best, b.best))
          .map((group) => {
            const result: SearchGroup = { roomId: group.room.roomId, total: group.total, records: [] };
            groups.push(result);
            return [result.roomId, result];
          })
      );
      for (const record of records) byRoom.get(record.roomId)?.records.push(record);
    }
    return {
      owner,
      selfIdentity: identity(selfPerson),
      persistent: this.persistent,
      records,
      total,
      hasMore: offset! + limit! < total,
      matchedRooms: matchedRooms.size,
      mediaCounts,
      availableMediaTypes,
      ...(grouped ? { groups } : {}),
      stats,
      coverage
    };
  },

  async _streamRoom(
    this: Store,
    owner: string,
    roomId: string,
    directory: DirectoryLike | undefined,
    send: (records: MessageRecord[]) => void
  ): Promise<RoomResult> {
    const tx = await this.transaction(['accounts', 'rooms', 'msgs', 'people'], 'readonly');
    const acc = await this._getAccount(tx, owner);
    const room = acc ? await this._getRoomById(tx, acc.a, roomId) : null;
    const self = acc ? await this._getPerson(tx, acc.a, owner) : null;
    const people = new Map<string, PersonRow | null | undefined>(),
      identities = new Map<string, Partial<Identity>>(),
      mediaCounts = emptyMediaCounts(),
      mediaFlags = Object.entries(MEDIA_BITS) as Array<[MediaType, number]>;
    const stats = {
      messages: acc?.stats?.messages || 0,
      rooms: acc?.stats?.rooms || 0,
      completeRooms: acc?.stats?.completeRooms || 0,
      approxBytes: acc?.stats?.bytes || 0,
      ...(acc?.stats?.unknownEvents ? { unknownEvents: acc.stats.unknownEvents } : {})
    };
    let total = 0,
      records: MessageRecord[] = [],
      packetSize = 0;
    const flush = () => {
      if (records.length) send(records);
      records = [];
      packetSize = 0;
    };
    const visible = (msg: MsgRow) => msg.b && !msg.e?.startsWith('~') && !msg.eb?.startsWith('~');
    const emit = async (messages: MsgRow[]) => {
      const senders = new Set(
        messages.filter((msg) => visible(msg) && !people.has(msg.u)).map((msg) => msg.u)
      );
      await Promise.all(
        [...senders].map(async (sender) =>
          people.set(sender, sender === owner ? self : await this._getPerson(tx, acc!.a, sender))
        )
      );
      for (const msg of messages) {
        if (!visible(msg)) continue;
        const record = this._materializeRecord(owner, roomId, msg, people, directory, identities);
        let size = 400;
        for (const value of Object.values(record)) if (typeof value === 'string') size += value.length * 6;
        if (records.length && packetSize + size > 1024 * 1024) flush();
        records.push(record);
        packetSize += size;
        total++;
        for (const [type, flag] of mediaFlags) if (msg.f! & flag) mediaCounts[type]++;
      }
      flush();
      // One batch needs at most 256 slots. Repeated speakers stay warm while
      // a long room with many old participants leaves bounded lookup state.
      while (people.size > 1024) people.delete(people.keys().next().value!);
      while (identities.size > 1024) identities.delete(identities.keys().next().value!);
    };
    if (room && tx) {
      // One read transaction supplies a consistent snapshot while bounded key
      // ranges avoid cloning the whole conversation into the worker at once.
      const store = tx.objectStore('msgs'),
        upper = [acc!.a, room.n, '\uffff'];
      let lower: [number, number, string] = [acc!.a, room.n, ''],
        lowerOpen = false;
      while (true) {
        const batch = await request<MsgRow[]>(store.getAll(IDBKeyRange.bound(lower, upper, lowerOpen), 256));
        await emit(batch);
        if (batch.length < 256) break;
        lower = [acc!.a, room.n, batch.at(-1)!.e];
        lowerOpen = true;
      }
    } else if (room) {
      let batch: MsgRow[] = [];
      for (const msg of this.mem.msgs.values())
        if (msg.a === acc!.a && msg.n === room.n) {
          batch.push(msg);
          if (batch.length === 256) {
            await emit(batch);
            batch = [];
          }
        }
      await emit(batch);
    }
    return {
      owner,
      selfIdentity: identity(self),
      persistent: this.persistent,
      total,
      hasMore: false,
      matchedRooms: total ? 1 : 0,
      mediaCounts,
      availableMediaTypes: MEDIA_TYPES.filter((type) => (acc?.mediaTypeCounts?.[type] || 0) > 0),
      stats,
      coverage: room?.coverage || { complete: false, dateComplete: false }
    };
  }
};

export type StoredSearchMethods = Omit<typeof storedSearchMethods, '_searchStored'>;
