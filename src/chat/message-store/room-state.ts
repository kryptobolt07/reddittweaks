import type {
  CoverageSpan,
  DimensionBatch,
  HeadInput,
  RoomCoverage,
  RoomCoverageReport,
  RoomRow,
  SpanRow
} from './types';
import { str, MEDIA_BITS, parseSeq, bytes } from './event-records';
import { request, done, roomCompleteFromSpans } from './storage-helpers';
import { messageStoreEnv } from './validators';
import type { Store } from '../message-store';

export const roomStateMethods = {
  rememberDimensions(this: Store, batch: DimensionBatch) {
    return this.enqueueWrite(() => this.writeDimensions(batch));
  },
  async writeDimensions(this: Store, { owner, records }: Partial<DimensionBatch> = {}) {
    if (!messageStoreEnv.ownerOK(owner) || !Array.isArray(records) || records.length > 100)
      throw Error('Invalid image dimensions');
    for (const r of records)
      if (
        typeof r?.roomId !== 'string' ||
        !r.roomId ||
        r.roomId.length > 1000 ||
        typeof r.eventId !== 'string' ||
        !r.eventId ||
        r.eventId.length > 1000 ||
        !messageStoreEnv.previewURL(r.preview) ||
        !Number.isFinite(r.width) ||
        !Number.isFinite(r.height) ||
        r.width < 1 ||
        r.height < 1 ||
        r.width > 100000 ||
        r.height > 100000
      )
        throw Error('Invalid image dimensions');
    const tx = await this.transaction(
        ['accounts', 'rooms', 'msgs', 'rels', ...(this.trackChanges ? (['meta'] as const) : [])],
        'readwrite'
      ),
      completion = tx ? done(tx) : null;
    try {
      const acc = await this._getAccount(tx, owner!);
      if (!acc) {
        if (completion) await completion;
        return { owner, changed: false, roomIds: [] };
      }
      const a = acc.a,
        changed = new Set<string>();
      let deltaBytes = 0;
      const roomsUpdated: RoomRow[] = [];
      for (const r of records) {
        const room = await this._getRoomById(tx, a, r.roomId);
        if (!room) continue;
        const msg = await this._getMsg(tx, a, room.n, r.eventId);
        const cleanUrl = messageStoreEnv.previewURL(r.preview);
        if (!msg || !msg.b || !(msg.f! & MEDIA_BITS.image) || msg.v !== cleanUrl) continue;
        const w = Math.round(r.width),
          h = Math.round(r.height);
        if (msg.w === w && msg.h === h && msg.ds === 'decoded') continue;
        const prevB = msg.approxBytes ?? bytes(msg);
        const updated = { ...msg, w, h, ds: 'decoded' };
        // If unedited, persist decoded dimensions on msg; if edited, also update the applied edit in rels.
        if (msg.eb) {
          const rel = await this._getRel(tx, a, room.n, msg.eb);
          if (rel && !rel.x && rel.v === cleanUrl) {
            const prevRelB = rel.approxBytes ?? bytes(rel);
            const nextRel = { ...rel, w, h, ds: 'decoded' };
            delete nextRel.approxBytes;
            nextRel.approxBytes = bytes(nextRel);
            deltaBytes += nextRel.approxBytes - prevRelB;
            this._putRel(tx, nextRel);
          }
        }
        delete updated.approxBytes;
        updated.approxBytes = bytes(updated);
        deltaBytes += updated.approxBytes - prevB;
        this._putMsg(tx, updated);
        if (room.latest?.e === msg.e) {
          const prevRoomB = room.approxBytes ?? bytes(room);
          const nextRoom = { ...room, latest: { ...room.latest, w, h } };
          delete nextRoom.approxBytes;
          nextRoom.approxBytes = bytes(nextRoom);
          deltaBytes += nextRoom.approxBytes - prevRoomB;
          this._putRoom(tx, nextRoom);
          roomsUpdated.push(nextRoom);
        }
        changed.add(r.roomId);
      }
      if (changed.size > 0) {
        acc.stats = { ...acc.stats, bytes: Math.max(0, (acc.stats?.bytes || 0) + deltaBytes) };
        this._putAccount(tx, acc);
      }
      if (completion) await completion;
      if (changed.size > 0)
        this.patchProjection(owner!, (proj) => {
          proj.account = acc;
          for (const rm of roomsUpdated) proj.registerRoom(rm);
        });
      if (changed.size > 0 && this.onStatsDelta)
        this.onStatsDelta({
          owner: owner!,
          messages: 0,
          rooms: 0,
          completeRooms: 0,
          approxBytes: deltaBytes
        });
      return { owner: owner!, changed: changed.size > 0, roomIds: [...changed] };
    } catch (error) {
      try {
        tx?.abort();
      } catch {}
      await completion?.catch(() => {});
      throw error;
    }
  },

  // --- Coverage, Inaccessible, HeadSeen APIs (Phases B & C) ---
  async coverage(this: Store, owner: string, roomIds?: string[]) {
    if (!messageStoreEnv.ownerOK(owner)) throw Error('Invalid account');
    const tx = await this.transaction(['accounts', 'rooms', 'spans'], 'readonly');
    const acc = await this._getAccount(tx, owner);
    if (!acc) return { owner, rooms: {} as Record<string, RoomCoverageReport> };
    const a = acc.a;
    const roomList = Array.isArray(roomIds)
      ? ((await Promise.all(roomIds.map((id) => this._getRoomById(tx, a, id)))).filter(Boolean) as RoomRow[])
      : await this._getAllRooms(tx, a);
    const spansByRoom = new Map<number, SpanRow[]>();
    if (tx && !Array.isArray(roomIds)) {
      const spans = await request<SpanRow[]>(
        tx.objectStore('spans').getAll(IDBKeyRange.bound([a, 0], [a, Number.MAX_SAFE_INTEGER, []]))
      );
      for (const span of spans) {
        if (!spansByRoom.has(span.n)) spansByRoom.set(span.n, []);
        spansByRoom.get(span.n)!.push(span);
      }
    }
    const bulk = tx && !Array.isArray(roomIds),
      out: Record<string, RoomCoverageReport> = {};
    for (const rm of roomList) {
      const spanList = bulk ? spansByRoom.get(rm.n) || [] : await this._getSpans(tx, a, rm.n);
      const byScope: Record<string, CoverageSpan[]> = {};
      for (const sp of spanList) {
        if (!byScope[sp.p]) byScope[sp.p] = [];
        byScope[sp.p].push({
          lo: sp.lo,
          hi: sp.hi,
          tLo: sp.tLo,
          tHi: sp.tHi,
          bottom: sp.bottom,
          at: sp.at,
          src: sp.src
        });
      }
      for (const list of Object.values(byScope)) list.sort((x, y) => x.hi - y.hi);
      out[rm.roomId] = {
        spans: byScope,
        headSeen: rm.headSeen || null,
        threads: rm.threads || {},
        inaccessible: rm.inaccessible || null,
        legacyComplete: rm.legacyComplete || null,
        unknownCount: rm.unknownCount || 0,
        coverage: rm.coverage || { complete: false, dateComplete: false },
        latest: rm.latest || null,
        msgCount: rm.msgCount || 0
      };
    }
    return { owner, rooms: out };
  },

  markInaccessible(this: Store, owner: string, roomId: string, status?: number) {
    return this.enqueueWrite(() => this._writeInaccessible(owner, roomId, status));
  },
  async _writeInaccessible(this: Store, owner: string, roomId: string, status?: number) {
    if (!messageStoreEnv.ownerOK(owner) || typeof roomId !== 'string' || !roomId || roomId.length > 1000)
      throw Error('Invalid room');
    const initial = await this._initialMigration(owner);
    const tx = await this.transaction(['accounts', 'rooms', 'meta'], 'readwrite'),
      completion = tx ? done(tx) : null;
    try {
      const acc = await this._ensureAccount(tx, owner, initial);
      let rm = await this._getRoomById(tx, acc.a, roomId);
      const isNew = !rm,
        prevComplete = rm?.coverage?.complete ? 1 : 0,
        prevBytes = rm ? (rm.approxBytes ?? bytes(rm)) : 0;
      if (!rm) {
        const n = acc.nextRoom++;
        rm = {
          a: acc.a,
          n,
          roomId,
          latest: null,
          headSeen: null,
          threads: {},
          inaccessible: null,
          legacyComplete: null,
          coverage: { complete: false, dateComplete: false, dates: { from: '', to: '' } },
          msgCount: 0,
          unknownCount: 0,
          approxBytes: 0
        };
      } else rm = { ...rm, coverage: { ...(rm.coverage || {}), complete: false } as RoomCoverage };
      rm.inaccessible = { status: Number(status) || 403, at: Date.now() };
      delete rm.approxBytes;
      rm.approxBytes = bytes(rm);
      const deltaBytes = rm.approxBytes - prevBytes;
      this._putRoom(tx, rm);
      acc.stats = {
        ...acc.stats,
        rooms: (acc.stats?.rooms || 0) + (isNew ? 1 : 0),
        completeRooms: Math.max(0, (acc.stats?.completeRooms || 0) - prevComplete),
        bytes: Math.max(0, (acc.stats?.bytes || 0) + deltaBytes)
      };
      this._putAccount(tx, acc);
      if (completion) await completion;
      this.patchProjection(owner, (proj) => {
        proj.registerRoom(rm);
        proj.account = acc;
      });
      if (this.onStatsDelta)
        this.onStatsDelta({
          owner,
          messages: 0,
          rooms: isNew ? 1 : 0,
          completeRooms: -prevComplete,
          approxBytes: deltaBytes
        });
      return { owner, roomId, inaccessible: rm.inaccessible };
    } catch (error) {
      try {
        tx?.abort();
      } catch {}
      await completion?.catch(() => {});
      throw error;
    }
  },

  updateHeads(this: Store, owner: string, heads: HeadInput[]) {
    return this.enqueueWrite(() => this._writeHeads(owner, heads));
  },
  async _writeHeads(this: Store, owner: string, heads: HeadInput[]) {
    if (!messageStoreEnv.ownerOK(owner) || !Array.isArray(heads)) throw Error('Invalid head update');
    const initial = await this._initialMigration(owner);
    const tx = await this.transaction(['accounts', 'rooms', 'spans', 'meta'], 'readwrite'),
      completion = tx ? done(tx) : null;
    try {
      const acc = await this._ensureAccount(tx, owner, initial);
      const now = Date.now();
      let deltaRooms = 0,
        deltaComplete = 0,
        deltaBytes = 0;
      const updatedRooms: RoomRow[] = [];
      for (const item of heads) {
        const roomId = str(item?.roomId);
        if (!roomId) continue;
        const parsed = parseSeq(item.lastSeq);
        if (!parsed) continue;
        let rm = await this._getRoomById(tx, acc.a, roomId);
        const isNew = !rm,
          prevComplete = rm?.coverage?.complete ? 1 : 0,
          prevBytes = rm ? (rm.approxBytes ?? bytes(rm)) : 0;
        if (!rm) {
          const n = acc.nextRoom++;
          rm = {
            a: acc.a,
            n,
            roomId,
            latest: null,
            headSeen: { s: parsed.s, at: now },
            threads: {},
            inaccessible: null,
            legacyComplete: null,
            coverage: { complete: false, dateComplete: false, dates: { from: '', to: '' } },
            msgCount: 0,
            unknownCount: 0,
            approxBytes: 0
          };
        } else {
          if (rm.headSeen && rm.headSeen.s >= parsed.s) continue;
          rm = { ...rm, headSeen: { s: parsed.s, at: now } };
          const allSpans = await this._getSpans(tx, acc.a, rm.n);
          const byScope = new Map<string, SpanRow[]>();
          for (const sp of allSpans) {
            if (!byScope.has(sp.p)) byScope.set(sp.p, []);
            byScope.get(sp.p)!.push(sp);
          }
          if (byScope.size)
            rm.coverage = {
              ...(rm.coverage || {}),
              complete: roomCompleteFromSpans(rm, byScope)
            } as RoomCoverage;
        }
        delete rm.approxBytes;
        rm.approxBytes = bytes(rm);
        deltaBytes += rm.approxBytes - prevBytes;
        deltaRooms += isNew ? 1 : 0;
        deltaComplete += (rm.coverage?.complete ? 1 : 0) - prevComplete;
        this._putRoom(tx, rm);
        updatedRooms.push(rm);
      }
      if (updatedRooms.length) {
        acc.stats = {
          ...acc.stats,
          rooms: (acc.stats?.rooms || 0) + deltaRooms,
          completeRooms: Math.max(0, (acc.stats?.completeRooms || 0) + deltaComplete),
          bytes: Math.max(0, (acc.stats?.bytes || 0) + deltaBytes)
        };
        this._putAccount(tx, acc);
      }
      if (completion) await completion;
      if (updatedRooms.length)
        this.patchProjection(owner, (proj) => {
          for (const rm of updatedRooms) proj.registerRoom(rm);
          proj.account = acc;
        });
      if (updatedRooms.length && this.onStatsDelta)
        this.onStatsDelta({
          owner,
          messages: 0,
          rooms: deltaRooms,
          completeRooms: deltaComplete,
          approxBytes: deltaBytes
        });
      return { owner, updated: updatedRooms.length };
    } catch (error) {
      try {
        tx?.abort();
      } catch {}
      await completion?.catch(() => {});
      throw error;
    }
  }
};
