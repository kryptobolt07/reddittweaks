/* Extension-owned message storage (v2). O(batch) writes, verified coverage spans, and in-memory column search projection. */
import { installMethods } from '../core/install-methods';
import type {
  AccountRow,
  DirectoryLike,
  MemoryMirror,
  MetaRow,
  Migration,
  MigrationResult,
  MsgRow,
  PersonRow,
  RelRow,
  RoomRow,
  SearchResult,
  SpanRow,
  StatsDelta,
  StoredSearchParams,
  StoreName,
  CountResult
} from './message-store/types';
import type { StoreTx, ProjectionPatch, ProjectionLog, StoreOptions } from './message-store/internal-types';
import {
  MEDIA_BITS,
  emptyMediaCounts,
  parseSeq,
  isUnknownEvent,
  compact,
  bytes,
  order,
  reduce
} from './message-store/event-records';
import { request, done, mergeSpanList, changedKey } from './message-store/storage-helpers';
import type { AccountProjection, projectionTooLarge } from './message-store/projection';
import { LegacyV1Bridge } from './message-store/legacy-v1';
import { messageStoreEnv } from './message-store/validators';
import { ingestMethods } from './message-store/ingest';
import { roomStateMethods } from './message-store/room-state';
import { projectionReadMethods } from './message-store/projection-reads';
import { searchMethods } from './message-store/search';
import { storedSearchMethods, type StoredSearchMethods } from './message-store/stored-search';
import { readbackMethods } from './message-store/readback';
import { accountStorageMethods } from './message-store/account-storage';
import { migrationMethods } from './message-store/migration';

export class Store {
  declare idb: IDBFactory | null;
  declare name: string;
  declare persistent: boolean;
  declare onStatsDelta: ((delta: StatsDelta) => void) | null;
  declare owner: string;
  declare keepProjection: (owner: string) => boolean;
  declare projectionBudget: number;
  declare migrateLegacy: boolean;
  declare trackChanges: boolean;
  declare changedRooms: WeakMap<IDBTransaction, Set<number>>;
  declare closed: boolean;
  declare legacyName: string | null;
  declare legacyShared: boolean;
  declare legacy: LegacyV1Bridge | null;
  declare writeEpoch: number;
  declare activeWrites: number;
  declare database: Promise<IDBDatabase> | null;
  declare connection: IDBDatabase | null;
  declare queue: Promise<unknown>;
  declare projections: Map<string, AccountProjection>;
  declare projectionReads: Map<
    string,
    { promise: Promise<AccountProjection | typeof projectionTooLarge | null> }
  >;
  declare projectionLogs: Map<string, ProjectionLog>;
  declare migrationTasks: Map<string, Promise<MigrationResult>>;
  declare mem: MemoryMirror;
  // owner binds the store to one account's own database; anything for another account is refused.
  // legacy shares one v1 bridge between stores (a second open connection would block deleting v1). migrateLegacy=false
  // keeps v1 readable and dual-written without moving it: the account's own database takes it over instead.
  // trackChanges records which rooms' rows changed, in the same transaction, for the copy out of the shared database.
  constructor({
    indexedDB = globalThis.indexedDB,
    name = 'rcs-chat-v2',
    legacyName,
    legacy,
    onStatsDelta = null,
    owner = '',
    migrateLegacy = true,
    trackChanges = false,
    keepProjection = () => true,
    projectionBudget = 24 * 1024 * 1024
  }: StoreOptions = {}) {
    this.idb = indexedDB;
    this.name = name;
    this.persistent = Boolean(indexedDB);
    this.onStatsDelta = onStatsDelta;
    this.owner = owner;
    this.keepProjection = keepProjection;
    this.projectionBudget = projectionBudget;
    this.migrateLegacy = migrateLegacy;
    this.trackChanges = trackChanges;
    this.changedRooms = new WeakMap();
    this.closed = false;
    this.legacyName =
      legacyName !== undefined ? legacyName : name === 'rcs-chat-v2' ? 'rcs-messages-v1' : null;
    this.legacyShared = Boolean(legacy);
    this.legacy =
      (legacy as LegacyV1Bridge | null | undefined) ||
      (this.persistent && this.legacyName ? new LegacyV1Bridge(indexedDB, this.legacyName) : null);
    this.writeEpoch = 0;
    this.activeWrites = 0;
    this.database = null;
    this.connection = null;
    this.queue = Promise.resolve();
    this.projections = new Map(); // owner -> AccountProjection
    this.projectionReads = new Map();
    this.projectionLogs = new Map(); // owner -> patches from saves that finished while its projection was being built
    this.migrationTasks = new Map(); // owner -> Promise
    // In-memory store mirror when persistent === false.
    this.mem = {
      accounts: new Map(),
      rooms: new Map(),
      roomsById: new Map(),
      msgs: new Map(),
      rels: new Map(),
      relsByTarget: new Map(),
      spans: new Map(),
      people: new Map(),
      meta: new Map()
    };
  }
  forgetConnection(db: IDBDatabase) {
    if (this.connection === db) {
      this.connection = null;
      this.database = null;
    }
  }
  async db() {
    if (this.closed) throw Error('Saved messages were cleared. Please retry.');
    if (!this.persistent) return null;
    if (!this.database)
      this.database = new Promise<IDBDatabase>((resolve, reject) => {
        const open = this.idb!.open(this.name, 1);
        let blocked = false;
        open.onupgradeneeded = () => {
          const db = open.result;
          const accounts = db.createObjectStore('accounts', { keyPath: 'owner' });
          accounts.createIndex('a', 'a', { unique: true });
          const rooms = db.createObjectStore('rooms', { keyPath: ['a', 'n'] });
          rooms.createIndex('id', ['a', 'roomId'], { unique: true });
          const msgs = db.createObjectStore('msgs', { keyPath: ['a', 'n', 'e'] });
          msgs.createIndex('time', ['a', 't'], { unique: false });
          msgs.createIndex('order', ['a', 'n', 'p', 's'], { unique: false });
          const rels = db.createObjectStore('rels', { keyPath: ['a', 'n', 'e'] });
          rels.createIndex('target', ['a', 'n', 'target'], { unique: false });
          db.createObjectStore('spans', { keyPath: ['a', 'n', 'p', 'hi'] });
          db.createObjectStore('people', { keyPath: ['a', 'id'] });
          db.createObjectStore('meta', { keyPath: 'key' });
        };
        open.onsuccess = () => {
          const db = open.result;
          if (blocked) {
            db.close();
            return;
          }
          if (this.closed) {
            db.close();
            reject(Error('Saved messages were cleared. Please retry.'));
            return;
          }
          this.connection = db;
          db.onclose = () => this.forgetConnection(db);
          db.onversionchange = () => {
            this.forgetConnection(db);
            db.close();
          };
          resolve(db);
        };
        open.onerror = () => reject(open.error);
        open.onblocked = () => {
          blocked = true;
          reject(Error('Message database blocked'));
        };
      });
    const opening = this.database;
    try {
      return await opening;
    } catch (error) {
      if (this.database === opening) this.database = null;
      throw error;
    }
  }
  // Final: the database is being deleted, so nothing may reopen (and recreate) it.
  async close() {
    this.closed = true;
    const opening = this.database;
    await this.queue.catch(() => {});
    for (const task of [...this.migrationTasks.values()]) await task.catch(() => {});
    try {
      (await opening)?.close();
    } catch {}
    this.connection?.close();
    this.connection = null;
    this.database = null;
    this.dropProjection(null);
  }
  // Cached projections are published only when no write ran while they were read: the epoch moves when a write
  // starts and again when it settles, and activeWrites covers writes still running when a read finishes.
  beginWrite() {
    this.activeWrites++;
    this.writeEpoch++;
    let open = true;
    return () => {
      if (!open) return;
      open = false;
      this.activeWrites--;
      this.writeEpoch++;
    };
  }
  // Saves patch the cached projection in memory after they commit. While a projection is being built, the patches are
  // also kept and replayed onto it before it is published: every patch is keyed (upsert, remove, registerRoom,
  // people, account), so one already in the built snapshot is harmless, and the build is kept instead of thrown
  // away whenever a save overlapped it (during backfill, that was every search).
  patchProjection(owner: string, patch: ProjectionPatch) {
    const proj = this.projections.get(owner);
    if (proj) {
      patch(proj);
      if (!this.fitsProjection(proj.account)) this.projections.delete(owner);
    }
    const log = this.projectionLogs.get(owner);
    if (log && !log.dropped) log.push(patch);
  }
  dropProjection(owner: string | null) {
    // A build already under way answers only its own callers; later ones start afresh.
    if (owner) {
      this.projections.delete(owner);
      this.projectionReads.delete(owner);
      const log = this.projectionLogs.get(owner);
      if (log) log.dropped = true;
    } else {
      this.projections.clear();
      this.projectionReads.clear();
      for (const log of this.projectionLogs.values()) log.dropped = true;
    }
  }
  enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(async () => {
      const end = this.beginWrite();
      try {
        return await task();
      } finally {
        end();
      }
    });
    this.queue = result.catch(() => {});
    return result;
  }
  async transaction(names: StoreName | StoreName[], mode: IDBTransactionMode = 'readonly'): Promise<StoreTx> {
    if (mode === 'readwrite') this.writeEpoch++;
    for (let attempt = 0; attempt < 2; attempt++) {
      const db = await this.db();
      if (!db) return null;
      try {
        const tx = db.transaction(names, mode);
        if (mode === 'readwrite') {
          const end = this.beginWrite();
          tx.addEventListener?.('complete', end);
          tx.addEventListener?.('abort', end);
        }
        return tx;
      } catch (error) {
        if ((error as { name?: string } | null)?.name !== 'InvalidStateError') throw error;
        this.forgetConnection(db);
        try {
          db.close();
        } catch {}
        if (attempt) throw error;
      }
    }
  }

  // --- Low-level store adapters (uniform across IDB and memory fallback) ---
  _assertOwner(owner: string) {
    if (this.owner && owner !== this.owner) throw Error('Saved messages belong to another account');
  }
  async _getAccount(tx: StoreTx, owner: string): Promise<AccountRow | undefined> {
    this._assertOwner(owner);
    return tx ? request(tx.objectStore('accounts').get(owner)) : this.mem.accounts.get(owner);
  }
  // A brand-new account whose messages are still in v1 must not start out as migrated: they would never be copied.
  async _initialMigration(owner: string) {
    if (!this.legacy || !(await this.legacy.probe()) || (await this._readAccountQuick(owner)))
      return undefined;
    return (await this.legacy.hasOwner(owner)) ? { state: 'pending', cursor: '' } : undefined;
  }
  // Same transaction as the row itself, so a change can never be missed by the copy out of the shared database.
  _markChanged(tx: StoreTx, a: number, n: number) {
    if (!this.trackChanges || !tx) return;
    let rooms = this.changedRooms.get(tx);
    if (!rooms) {
      rooms = new Set();
      this.changedRooms.set(tx, rooms);
    }
    if (rooms.has(n)) return;
    rooms.add(n);
    tx.objectStore('meta').put({ key: changedKey(a, n), a, n, stamp: Date.now() + ':' + Math.random() });
  }
  async _ensureAccount(tx: StoreTx, owner: string, migration?: Migration) {
    let acc = await this._getAccount(tx, owner);
    if (acc) return acc;
    const meta = tx
      ? await request<MetaRow | undefined>(tx.objectStore('meta').get('nextAccount'))
      : this.mem.meta.get('nextAccount');
    const a = (meta?.value || 0) + 1;
    const nextMeta = { key: 'nextAccount', value: a };
    if (tx) tx.objectStore('meta').put(nextMeta);
    else this.mem.meta.set('nextAccount', nextMeta);
    acc = {
      owner,
      a,
      nextRoom: 1,
      nativeImportComplete: false,
      nativeReconciledAt: 0,
      migration: migration || { state: 'done', cursor: '' },
      stats: { messages: 0, rooms: 0, completeRooms: 0, bytes: 0, unknownEvents: 0 },
      mediaTypeCounts: emptyMediaCounts()
    };
    if (tx) tx.objectStore('accounts').put(acc);
    else this.mem.accounts.set(owner, acc);
    return acc;
  }
  _putAccount(tx: StoreTx, acc: AccountRow) {
    if (tx) tx.objectStore('accounts').put(acc);
    else this.mem.accounts.set(acc.owner, acc);
  }
  async _getRoomById(tx: StoreTx, a: number, roomId: string): Promise<RoomRow | undefined> {
    if (tx) return request(tx.objectStore('rooms').index('id').get([a, roomId]));
    const n = this.mem.roomsById.get(a + '\0' + roomId);
    return n !== undefined ? this.mem.rooms.get(a + '\0' + n) : undefined;
  }
  async _getAllRooms(tx: StoreTx, a: number): Promise<RoomRow[]> {
    if (tx)
      return request(tx.objectStore('rooms').getAll(IDBKeyRange.bound([a, 0], [a, Number.MAX_SAFE_INTEGER])));
    const out: RoomRow[] = [];
    for (const r of this.mem.rooms.values()) if (r.a === a) out.push(r);
    return out;
  }
  _putRoom(tx: StoreTx, room: RoomRow) {
    if (tx) tx.objectStore('rooms').put(room);
    else {
      this.mem.rooms.set(room.a + '\0' + room.n, room);
      this.mem.roomsById.set(room.a + '\0' + room.roomId, room.n);
    }
  }
  async _getMsg(tx: StoreTx, a: number, n: number, e: string): Promise<MsgRow | undefined> {
    return tx ? request(tx.objectStore('msgs').get([a, n, e])) : this.mem.msgs.get(a + '\0' + n + '\0' + e);
  }
  _putMsg(tx: StoreTx, msg: MsgRow) {
    this._markChanged(tx, msg.a, msg.n);
    if (tx) tx.objectStore('msgs').put(msg);
    else this.mem.msgs.set(msg.a + '\0' + msg.n + '\0' + msg.e, msg);
  }
  _deleteMsg(tx: StoreTx, a: number, n: number, e: string) {
    this._markChanged(tx, a, n);
    if (tx) tx.objectStore('msgs').delete([a, n, e]);
    else this.mem.msgs.delete(a + '\0' + n + '\0' + e);
  }
  async _getRoomMsgs(tx: StoreTx, a: number, n: number): Promise<MsgRow[]> {
    if (tx) return request(tx.objectStore('msgs').getAll(IDBKeyRange.bound([a, n, ''], [a, n, '\uffff'])));
    const out: MsgRow[] = [];
    for (const m of this.mem.msgs.values()) if (m.a === a && m.n === n) out.push(m);
    return out;
  }
  async _getRel(tx: StoreTx, a: number, n: number, e: string): Promise<RelRow | undefined> {
    return tx ? request(tx.objectStore('rels').get([a, n, e])) : this.mem.rels.get(a + '\0' + n + '\0' + e);
  }
  async _getRelsByTarget(tx: StoreTx, a: number, n: number, target: string): Promise<RelRow[]> {
    if (tx) return request(tx.objectStore('rels').index('target').getAll([a, n, target]));
    const set = this.mem.relsByTarget.get(a + '\0' + n + '\0' + target);
    return (
      set ? [...set].map((e) => this.mem.rels.get(a + '\0' + n + '\0' + e)).filter(Boolean) : []
    ) as RelRow[];
  }
  async _getRoomRels(tx: StoreTx, a: number, n: number): Promise<RelRow[]> {
    if (tx) return request(tx.objectStore('rels').getAll(IDBKeyRange.bound([a, n, ''], [a, n, '\uffff'])));
    const out: RelRow[] = [];
    for (const r of this.mem.rels.values()) if (r.a === a && r.n === n) out.push(r);
    return out;
  }
  _putRel(tx: StoreTx, rel: RelRow) {
    this._markChanged(tx, rel.a, rel.n);
    if (tx) tx.objectStore('rels').put(rel);
    else {
      this.mem.rels.set(rel.a + '\0' + rel.n + '\0' + rel.e, rel);
      const tk = rel.a + '\0' + rel.n + '\0' + rel.target;
      let set = this.mem.relsByTarget.get(tk);
      if (!set) {
        set = new Set();
        this.mem.relsByTarget.set(tk, set);
      }
      set.add(rel.e);
    }
  }
  async _getSpans(tx: StoreTx, a: number, n: number, p?: string): Promise<SpanRow[]> {
    if (tx) {
      const range =
        p !== undefined
          ? IDBKeyRange.bound([a, n, p, 0], [a, n, p, Number.MAX_SAFE_INTEGER])
          : IDBKeyRange.bound([a, n, '', 0], [a, n, '\uffff', Number.MAX_SAFE_INTEGER]);
      return request(tx.objectStore('spans').getAll(range));
    }
    const out: SpanRow[] = [];
    for (const sp of this.mem.spans.values())
      if (sp.a === a && sp.n === n && (p === undefined || sp.p === p)) out.push(sp);
    return out;
  }
  _putSpan(tx: StoreTx, sp: SpanRow) {
    if (tx) tx.objectStore('spans').put(sp);
    else this.mem.spans.set(sp.a + '\0' + sp.n + '\0' + sp.p + '\0' + sp.hi, sp);
  }
  _deleteSpan(tx: StoreTx, a: number, n: number, p: string, hi: number) {
    if (tx) tx.objectStore('spans').delete([a, n, p, hi]);
    else this.mem.spans.delete(a + '\0' + n + '\0' + p + '\0' + hi);
  }
  async _getPerson(tx: StoreTx, a: number, id: string): Promise<PersonRow | undefined> {
    return tx ? request(tx.objectStore('people').get([a, id])) : this.mem.people.get(a + '\0' + id);
  }
  async _getAllPeople(tx: StoreTx, a: number): Promise<PersonRow[]> {
    if (tx) return request(tx.objectStore('people').getAll(IDBKeyRange.bound([a, ''], [a, '\uffff'])));
    const out: PersonRow[] = [];
    for (const p of this.mem.people.values()) if (p.a === a) out.push(p);
    return out;
  }
  _putPerson(tx: StoreTx, person: PersonRow) {
    if (tx) tx.objectStore('people').put(person);
    else this.mem.people.set(person.a + '\0' + person.id, person);
  }

  _adjustMediaTypeCounts(acc: AccountRow, flags: number, delta: number) {
    if (!flags) return;
    acc.mediaTypeCounts ||= emptyMediaCounts();
    if (flags & MEDIA_BITS.image)
      acc.mediaTypeCounts.image = Math.max(0, (acc.mediaTypeCounts.image || 0) + delta);
    if (flags & MEDIA_BITS.gif) acc.mediaTypeCounts.gif = Math.max(0, (acc.mediaTypeCounts.gif || 0) + delta);
    if (flags & MEDIA_BITS.video)
      acc.mediaTypeCounts.video = Math.max(0, (acc.mediaTypeCounts.video || 0) + delta);
    if (flags & MEDIA_BITS.audio)
      acc.mediaTypeCounts.audio = Math.max(0, (acc.mediaTypeCounts.audio || 0) + delta);
    if (flags & MEDIA_BITS.file)
      acc.mediaTypeCounts.file = Math.max(0, (acc.mediaTypeCounts.file || 0) + delta);
    if (flags & MEDIA_BITS.link)
      acc.mediaTypeCounts.link = Math.max(0, (acc.mediaTypeCounts.link || 0) + delta);
  }
}

type IngestMethods = typeof ingestMethods;
type RoomStateMethods = typeof roomStateMethods;
type ProjectionReadMethods = typeof projectionReadMethods;
type SearchMethods = typeof searchMethods;
type ReadbackMethods = typeof readbackMethods;
type AccountStorageMethods = typeof accountStorageMethods;
type MigrationMethods = typeof migrationMethods;
export interface Store
  extends IngestMethods,
    RoomStateMethods,
    ProjectionReadMethods,
    SearchMethods,
    StoredSearchMethods,
    ReadbackMethods,
    AccountStorageMethods,
    MigrationMethods {
  _searchStored(
    owner: string,
    params: StoredSearchParams & { countOnly: true },
    directory?: DirectoryLike
  ): Promise<CountResult>;
  _searchStored(
    owner: string,
    params: StoredSearchParams & { countOnly?: false },
    directory?: DirectoryLike
  ): Promise<SearchResult>;
}

(() => {
  'use strict';
  const { ownerOK, previewURL } = globalThis.RCSMessageShared;
  messageStoreEnv.ownerOK = ownerOK;
  messageStoreEnv.previewURL = previewURL;
  installMethods(
    Store,
    ingestMethods,
    roomStateMethods,
    projectionReadMethods,
    searchMethods,
    storedSearchMethods,
    readbackMethods,
    accountStorageMethods,
    migrationMethods
  );
  globalThis.RCSMessageStore = Object.freeze({
    Store,
    LegacyV1Bridge,
    compact,
    reduce,
    ownerOK,
    previewURL,
    parseSeq,
    isUnknownEvent,
    mergeSpanList,
    MEDIA_BITS
  });
})();
