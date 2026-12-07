import type {
  AccountRow,
  AccountStats,
  CompactEvent,
  DirectoryLike,
  MessageRecord,
  PersonRow,
  RoomResult,
  RoomRow,
  StatsReport,
  SummariesResult,
  SummaryRecord,
  V1Row
} from './types';
import { bytes, identity } from './event-records';
import { request, done, attachTypeFromFlags } from './storage-helpers';
import { messageStoreEnv } from './validators';
import type { Store } from '../message-store';

export const readbackMethods = {
  async messageBodies(this: Store, owner: string, ids: Array<[string, string]>) {
    if (
      !messageStoreEnv.ownerOK(owner) ||
      !Array.isArray(ids) ||
      ids.length > 64 ||
      ids.some(
        (pair) =>
          !Array.isArray(pair) ||
          pair.length !== 2 ||
          pair.some((id) => typeof id !== 'string' || !id || id.length > 1000)
      )
    )
      throw Error('Invalid message lookup');
    const tx = await this.transaction(['accounts', 'rooms', 'msgs'], 'readonly');
    const account = await this._getAccount(tx, owner);
    if (!account) return { owner, bodies: [] as Array<{ roomId: string; id: string; text: string }> };
    const rooms = new Map<string, Promise<RoomRow | undefined>>();
    for (const [roomId] of ids)
      if (!rooms.has(roomId)) rooms.set(roomId, this._getRoomById(tx, account.a, roomId));
    const records = await Promise.all(
      ids.map(async ([roomId, id]) => {
        const room = await rooms.get(roomId);
        if (!room) return null;
        const message = await this._getMsg(tx, account.a, room.n, id);
        if (!message?.b || message.e.startsWith('~') || message.eb?.startsWith('~')) return null;
        return { roomId, id, text: message.b };
      })
    );
    return {
      owner,
      bodies: records.filter(Boolean) as Array<{ roomId: string; id: string; text: string }>
    };
  },
  async room(
    this: Store,
    owner: string,
    roomId: string,
    directory?: DirectoryLike,
    { committed = false, send }: { committed?: boolean; send?: (records: MessageRecord[]) => void } = {}
  ): Promise<RoomResult> {
    if (!messageStoreEnv.ownerOK(owner)) throw Error('Invalid account');
    if (typeof roomId !== 'string' || !roomId || roomId.length > 1000) throw Error('Invalid room');
    if (!committed) await this.queue;
    if (this.legacy && (await this.legacy.probe())) {
      const acc = await this._readAccountQuick(owner);
      if (!acc || acc.migration?.state !== 'done') {
        this.ensureMigration(owner).catch(() => {});
        const v1Res = await this.legacy.searchV1(
          owner,
          { query: '', roomId, dates: {}, limit: Infinity, offset: 0 },
          directory
        );
        if (v1Res) {
          if (!send) return v1Res;
          const { records, ...metadata } = v1Res;
          for (let i = 0; i < records.length; i += 16) send(records.slice(i, i + 16));
          return metadata;
        }
      }
    }
    if (send) return this._streamRoom(owner, roomId, directory, send);
    const records: MessageRecord[] = [];
    const metadata = await this._streamRoom(owner, roomId, directory, (batch) => records.push(...batch));
    records.sort(
      (a, b) =>
        (Date.parse(b.timestamp as string) || 0) - (Date.parse(a.timestamp as string) || 0) ||
        a.id.localeCompare(b.id)
    );
    return { ...metadata, records };
  },

  async summaries(
    this: Store,
    owner: string,
    { committed = false }: { committed?: boolean } = {}
  ): Promise<SummariesResult> {
    if (!messageStoreEnv.ownerOK(owner)) throw Error('Invalid account');
    if (!committed) await this.queue;
    const tx = await this.transaction(['accounts', 'rooms', 'people'], 'readonly');
    const acc = await this._getAccount(tx, owner);
    if (!acc) return { owner, selfIdentity: null, persistent: this.persistent, summaries: [] };
    const [roomList, peopleList] = await Promise.all([
      this._getAllRooms(tx, acc.a),
      this._getAllPeople(tx, acc.a)
    ]);
    const peopleMap = new Map(peopleList.map((p) => [p.id, p]));
    const summaries: SummaryRecord[] = [];
    for (const rm of roomList) {
      const latest = rm.latest;
      if (!latest || !latest.b) continue;
      summaries.push({
        id: latest.e,
        roomId: rm.roomId,
        attachmentType: attachTypeFromFlags(latest.f || 0),
        attachmentMime: latest.m || '',
        attachmentPreview: latest.v || '',
        ...(latest.w && latest.h ? { attachmentWidth: latest.w, attachmentHeight: latest.h } : {}),
        text: latest.b.slice(0, 200),
        timestamp: latest.t ? new Date(latest.t).toISOString() : '',
        ...(latest.s != null ? { seq: latest.s } : {}),
        authorSelf: latest.u === owner,
        author: latest.u === owner ? 'You' : peopleMap.get(latest.u)?.name || ''
      });
    }
    summaries.sort(
      (a, b) =>
        (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0) || a.roomId.localeCompare(b.roomId)
    );
    return { owner, selfIdentity: identity(peopleMap.get(owner)), persistent: this.persistent, summaries };
  },

  // Backward-compatible inspection helper (never used in hot search/stats paths).
  async snapshot(
    this: Store,
    owner: string,
    roomId?: string,
    { committed = false }: { committed?: boolean } = {}
  ) {
    if (!messageStoreEnv.ownerOK(owner)) throw Error('Invalid account');
    if (!committed) await this.queue;
    const tx = await this.transaction(['accounts', 'rooms', 'msgs', 'rels', 'people'], 'readonly');
    const acc = await this._getAccount(tx, owner);
    if (!acc)
      return {
        rows: [] as V1Row[],
        people: {} as Record<string, PersonRow>,
        identityBytes: 0,
        nativeReconciledAt: 0,
        nativeImportComplete: false
      };
    const a = acc.a;
    const roomList = roomId
      ? ([await this._getRoomById(tx, a, roomId)].filter(Boolean) as RoomRow[])
      : await this._getAllRooms(tx, a);
    const peopleList = await this._getAllPeople(tx, a);
    const people: Record<string, PersonRow> = {};
    let identityBytes = 0;
    for (const p of peopleList) {
      people[p.id] = p;
      identityBytes += p.approxBytes ?? bytes(p);
    }
    const rows: V1Row[] = [];
    for (const rm of roomList) {
      const [msgs, rels] = await Promise.all([
        this._getRoomMsgs(tx, a, rm.n),
        this._getRoomRels(tx, a, rm.n)
      ]);
      const events: CompactEvent[] = [];
      for (const m of msgs) {
        const orig = m.orig || { b: m.b, f: m.f, m: m.m, v: m.v, w: m.w, h: m.h, ds: m.ds };
        events.push({
          id: m.e,
          room: rm.roomId,
          type: 'm.room.message',
          sender: m.u,
          time: m.t,
          body: orig.b || '',
          attachmentType: attachTypeFromFlags(orig.f || 0),
          attachmentMime: orig.m || '',
          ...(orig.v ? { attachmentPreview: orig.v } : {}),
          ...(orig.w && orig.h ? { attachmentWidth: orig.w, attachmentHeight: orig.h } : {}),
          replaces: '',
          thread: Boolean(m.th),
          threadRoot: m.th || '',
          redacts: '',
          redacted: false
        });
      }
      for (const r of rels) {
        events.push({
          id: r.e,
          room: rm.roomId,
          type: r.k === 'redact' ? 'm.room.redaction' : 'm.room.message',
          sender: r.u,
          time: r.t,
          body: r.x ? '' : r.b || '',
          attachmentType: r.x ? '' : attachTypeFromFlags(r.f || 0),
          attachmentMime: r.x ? '' : r.m || '',
          attachmentPreview: r.x ? '' : r.v || '',
          replaces: r.k === 'edit' ? r.target : '',
          thread: false,
          threadRoot: '',
          redacts: r.k === 'redact' ? r.target : '',
          redacted: Boolean(r.x)
        });
      }
      const records = msgs
        .filter((m) => m.b)
        .map((m) => ({
          id: m.e,
          bodyEvent: m.eb || m.e,
          sender: m.u,
          time: m.t,
          thread: Boolean(m.th),
          threadRoot: m.th || ''
        }));
      rows.push({
        owner,
        roomId: rm.roomId,
        events,
        records,
        coverage: rm.coverage || { complete: false, dateComplete: false },
        approxBytes: rm.approxBytes || 0
      });
    }
    return {
      rows,
      people,
      identityBytes,
      nativeReconciledAt: acc.nativeReconciledAt || 0,
      nativeImportComplete: Boolean(acc.nativeImportComplete)
    };
  },

  async importState(this: Store, owner: string, mark = false) {
    if (!messageStoreEnv.ownerOK(owner)) throw Error('Invalid account');
    await this.queue;
    const initial = mark ? await this._initialMigration(owner) : undefined;
    const tx = await this.transaction(['accounts', 'meta'], mark ? 'readwrite' : 'readonly'),
      completion = tx && mark ? done(tx) : null;
    try {
      let acc = await this._getAccount(tx, owner);
      if (mark) {
        acc ||= await this._ensureAccount(tx, owner, initial);
        acc = { ...acc, nativeImportComplete: true, nativeReconciledAt: Date.now() };
        this._putAccount(tx, acc);
      }
      if (completion) await completion;
      if (acc)
        this.patchProjection(owner, (proj) => {
          proj.account = acc!;
        });
      return mark || Boolean(acc?.nativeImportComplete);
    } catch (error) {
      try {
        tx?.abort();
      } catch {}
      await completion?.catch(() => {});
      throw error;
    }
  },

  async stats(
    this: Store,
    owner?: string,
    { committed = false, includeOwners = false }: { committed?: boolean; includeOwners?: boolean } = {}
  ): Promise<StatsReport> {
    if (owner && !messageStoreEnv.ownerOK(owner)) throw Error('Invalid account');
    if (!committed) await this.queue;
    const tx = await this.transaction('accounts', 'readonly');
    if (owner) {
      const acc = await this._getAccount(tx, owner);
      const s: AccountStats = acc?.stats || { messages: 0, rooms: 0, completeRooms: 0, bytes: 0 };
      return {
        owner,
        persistent: this.persistent,
        nativeImportComplete: Boolean(acc?.nativeImportComplete),
        nativeReconciledAt: acc?.nativeReconciledAt || 0,
        stats: {
          messages: s.messages || 0,
          rooms: s.rooms || 0,
          completeRooms: s.completeRooms || 0,
          approxBytes: s.bytes || 0,
          ...(s.unknownEvents ? { unknownEvents: s.unknownEvents } : {})
        }
      };
    }
    const all = tx
      ? await request<AccountRow[]>(tx.objectStore('accounts').getAll())
      : [...this.mem.accounts.values()];
    const active = all.filter(
      (acc) =>
        (acc.stats?.messages || 0) > 0 ||
        (acc.stats?.rooms || 0) > 0 ||
        (acc.stats?.bytes || 0) > 0 ||
        acc.nativeImportComplete
    );
    const totals = { messages: 0, rooms: 0, completeRooms: 0, approxBytes: 0 };
    for (const acc of active) {
      totals.messages += acc.stats?.messages || 0;
      totals.rooms += acc.stats?.rooms || 0;
      totals.completeRooms += acc.stats?.completeRooms || 0;
      totals.approxBytes += acc.stats?.bytes || 0;
    }
    return {
      persistent: this.persistent,
      accounts: active.length,
      ...(includeOwners ? { owners: active.map((acc) => acc.owner) } : {}),
      stats: totals
    };
  }
};
