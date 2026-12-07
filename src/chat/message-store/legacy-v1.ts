import type {
  CompactEvent,
  DirectoryLike,
  Identity,
  IngestBatch,
  MediaCounts,
  MediaType,
  MessageRecord,
  SearchParams,
  SearchResult,
  V1Identities,
  V1Record,
  V1Row
} from './types';
import type { MessageCore } from './internal-types';
import {
  str,
  serverRecord,
  MEDIA_TYPES,
  compact,
  bytes,
  reduce,
  identity,
  mergeIdentity,
  LINK_RE
} from './event-records';
import { request, done } from './storage-helpers';
import { messageStoreEnv } from './validators';

// Lightweight read-only + dual-write helper for legacy rcs-messages-v1 during migration.
export class LegacyV1Bridge {
  declare idb: IDBFactory | null;
  declare name: string | null;
  declare dbPromise: Promise<IDBDatabase> | null;
  declare checked: boolean;
  declare exists: boolean;
  declare probing: Promise<boolean> | null | undefined;
  constructor(idb: IDBFactory | null, name: string | null) {
    this.idb = idb;
    this.name = name;
    this.dbPromise = null;
    this.checked = false;
    this.exists = false;
  }
  // One probe shared by every caller: a second caller must not read "no v1" while the first is still opening it.
  probe() {
    return this.checked
      ? Promise.resolve(this.exists)
      : (this.probing ||= this._probe().finally(() => {
          this.checked = true;
          this.probing = null;
        }));
  }
  async _probe() {
    if (!this.idb || !this.name) return false;
    try {
      const db = await new Promise<IDBDatabase | null>((resolve, reject) => {
        const open = this.idb!.open(this.name!, 1);
        let created = false;
        open.onupgradeneeded = (e) => {
          if (e.oldVersion === 0) {
            created = true;
            try {
              open.transaction!.abort();
            } catch {}
          }
        };
        open.onsuccess = () => {
          if (created) {
            open.result.close();
            resolve(null);
          } else resolve(open.result);
        };
        open.onerror = () => resolve(null);
        open.onblocked = () => resolve(null);
      });
      if (db) {
        this.exists = db.objectStoreNames.contains('rooms') && db.objectStoreNames.contains('identities');
        if (this.exists) this.dbPromise = Promise.resolve(db);
        else db.close();
      }
    } catch {
      this.exists = false;
    }
    return this.exists;
  }
  async db() {
    if (!(await this.probe())) return null;
    if (!this.dbPromise) {
      this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        const open = this.idb!.open(this.name!, 1);
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
        open.onblocked = () => reject(Error('Legacy database blocked'));
      });
    }
    return this.dbPromise;
  }
  async closeAndDelete() {
    try {
      const db = this.dbPromise ? await this.dbPromise.catch(() => null) : null;
      db?.close();
    } catch {}
    this.dbPromise = null;
    this.exists = false;
    this.checked = true;
    if (this.idb?.deleteDatabase && this.name) {
      await new Promise<void>((resolve) => {
        const req = this.idb!.deleteDatabase(this.name!);
        req.onsuccess = req.onerror = req.onblocked = () => resolve();
      });
    }
  }
  async owners() {
    const db = await this.db();
    if (!db) return [];
    const tx = db.transaction(['rooms', 'identities'], 'readonly');
    const [roomKeys, idKeys] = await Promise.all([
      request(tx.objectStore('rooms').getAllKeys()),
      request(tx.objectStore('identities').getAllKeys())
    ]);
    const set = new Set<string>();
    for (const k of roomKeys) if (Array.isArray(k) && messageStoreEnv.ownerOK(k[0])) set.add(k[0]);
    for (const k of idKeys) if (messageStoreEnv.ownerOK(k)) set.add(k);
    return [...set];
  }
  async hasOwner(owner: string) {
    const db = await this.db();
    if (!db) return false;
    const tx = db.transaction(['rooms', 'identities'], 'readonly');
    const [rooms, id] = await Promise.all([
      request(tx.objectStore('rooms').count(IDBKeyRange.bound([owner, ''], [owner, '\uffff']))),
      request(tx.objectStore('identities').count(owner))
    ]);
    return rooms > 0 || id > 0;
  }
  async readRoomBatch(
    owner: string,
    afterRoomId?: string,
    limit = 25
  ): Promise<{ rows: V1Row[]; done: boolean }> {
    const db = await this.db();
    if (!db) return { rows: [], done: true };
    const tx = db.transaction('rooms', 'readonly');
    const range = afterRoomId
      ? IDBKeyRange.bound([owner, afterRoomId], [owner, '\uffff'], true, false)
      : IDBKeyRange.bound([owner, ''], [owner, '\uffff']);
    const rows: V1Row[] = [];
    await new Promise<void>((resolve, reject) => {
      const req = tx.objectStore('rooms').openCursor(range);
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor || rows.length >= limit) {
          resolve();
          return;
        }
        rows.push(cursor.value);
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });
    return { rows, done: rows.length < limit };
  }
  async readIdentities(owner: string): Promise<V1Identities | null | undefined> {
    const db = await this.db();
    if (!db) return null;
    const tx = db.transaction('identities', 'readonly');
    return request(tx.objectStore('identities').get(owner));
  }
  async clearOwner(owner?: string) {
    const db = await this.db();
    if (!db) return;
    const tx = db.transaction(['rooms', 'identities'], 'readwrite');
    const completion = done(tx);
    if (!owner) {
      tx.objectStore('rooms').clear();
      tx.objectStore('identities').clear();
    } else {
      const keys = await request(
        tx.objectStore('rooms').getAllKeys(IDBKeyRange.bound([owner, ''], [owner, '\uffff']))
      );
      for (const k of keys) tx.objectStore('rooms').delete(k);
      tx.objectStore('identities').delete(owner);
    }
    await completion;
  }
  async dualWriteIngest(batch: IngestBatch) {
    const db = await this.db();
    if (!db) return;
    const grouped = new Map<string, CompactEvent[]>();
    for (const raw of batch.events || []) {
      const ev = compact(raw, batch.roomId);
      if (ev) {
        if (!grouped.has(ev.room)) grouped.set(ev.room, []);
        grouped.get(ev.room)!.push(ev);
      }
    }
    if (batch.roomId && !grouped.has(batch.roomId)) grouped.set(str(batch.roomId), []);
    const tx = db.transaction(['rooms', 'identities'], 'readwrite'),
      completion = done(tx);
    try {
      const prevId = await request(tx.objectStore('identities').get(batch.owner));
      const people: Record<string, Identity> = { ...prevId?.people };
      let idChanged = false;
      for (const raw of batch.identities || []) {
        const p = identity(raw);
        if (p) {
          const merged = mergeIdentity(people[p.id], p);
          if (JSON.stringify(people[p.id]) !== JSON.stringify(merged)) {
            people[p.id] = merged as Identity;
            idChanged = true;
          }
        }
      }
      if (idChanged) {
        const saved: V1Identities = { ...prevId, owner: batch.owner, people };
        delete saved.approxBytes;
        saved.approxBytes = bytes(saved);
        tx.objectStore('identities').put(saved);
      }
      for (const [roomId, events] of grouped) {
        const before = await request(tx.objectStore('rooms').get([batch.owner, roomId]));
        const coverage = roomId === batch.roomId ? batch.coverage : undefined;
        const row = reduce(before || { owner: batch.owner, roomId, events: [] }, events, coverage);
        tx.objectStore('rooms').put(row);
      }
      await completion;
    } catch {
      try {
        tx.abort();
      } catch {}
    }
  }
  async searchV1(
    owner: string,
    params: SearchParams,
    directory?: DirectoryLike
  ): Promise<SearchResult | null> {
    const db = await this.db();
    if (!db) return null;
    const tx = db.transaction(['rooms', 'identities'], 'readonly');
    const [found, identities] = await Promise.all([
      request(
        params.roomId
          ? tx.objectStore('rooms').get([owner, params.roomId])
          : tx.objectStore('rooms').getAll(IDBKeyRange.bound([owner, ''], [owner, '\uffff']))
      ),
      request(tx.objectStore('identities').get(owner))
    ]);
    const rows = (params.roomId ? (found ? [found] : []) : (found as V1Row[])).map((row: V1Row) =>
      row.records.some((r: V1Record) => !serverRecord(r))
        ? { ...row, records: row.records.filter(serverRecord) }
        : row
    );
    const people = identities?.people || {};
    const parsed = (RCSCore as unknown as MessageCore).parseQuery(params.query || ''),
      match = (RCSCore as unknown as MessageCore).prepareQuery(parsed, {
        from: params.from || 'all',
        wholeWord: Boolean(params.wholeWord),
        dates: params.dates || {},
        ignoreMedia: true
      }),
      finalMatch = (RCSCore as unknown as MessageCore).prepareQuery(parsed, {
        from: params.from || 'all',
        wholeWord: Boolean(params.wholeWord),
        dates: params.dates || {}
      });
    const mediaEntries = Object.entries((RCSCore as unknown as MessageCore).mediaKinds) as Array<
        [MediaType, number]
      >,
      mediaCounts = Object.fromEntries(mediaEntries.map(([t]) => [t, 0])) as unknown as MediaCounts,
      records: MessageRecord[] = [],
      times = new Map<MessageRecord, number>(),
      idCache = new Map<string, Partial<Identity>>(),
      allowed = params.roomIds ? new Set(params.roomIds) : null,
      mediaTypes = new Set<string>();
    for (const row of rows) {
      const ledger = new Map(row.events.map((e): [string, CompactEvent] => [e.id, e])),
        included = (!params.roomId || row.roomId === params.roomId) && (!allowed || allowed.has(row.roomId));
      for (const rec of row.records) {
        const be = ledger.get(rec.bodyEvent);
        if (be?.body) {
          if (be.attachmentType) mediaTypes.add(be.attachmentType);
          if (be.attachmentType === 'image' && be.attachmentMime === 'image/gif') mediaTypes.add('gif');
          if (LINK_RE.test(be.body)) mediaTypes.add('link');
        }
        if (!included) continue;
        let person = idCache.get(rec.sender);
        if (!person) {
          person = mergeIdentity(people[rec.sender] || {}, {
            ...(directory?.identities?.[rec.sender] || {}),
            id: rec.sender
          });
          idCache.set(rec.sender, person);
        }
        const self = rec.sender === owner;
        const msg = {
          id: rec.id,
          roomId: row.roomId,
          text: be?.body || '',
          sender: rec.sender,
          timestamp: rec.time || NaN,
          attachmentType: be?.attachmentType || '',
          attachmentMime: be?.attachmentMime || '',
          attachmentPreview: be?.attachmentPreview || '',
          ...(be?.attachmentWidth
            ? { attachmentWidth: be.attachmentWidth, attachmentHeight: be.attachmentHeight }
            : {}),
          author: self ? 'You' : person.name || rec.sender,
          authorSelf: self,
          authorHistorical: Boolean(person.historical),
          authorUnavailable: Boolean(person.unavailable),
          avatar: person.avatar || '',
          thread: rec.thread,
          threadRoot: rec.threadRoot,
          ...(person.aliases?.length ? { authorAliases: person.aliases } : {})
        };
        if (msg.text && match(msg)) {
          const fl = (RCSCore as unknown as MessageCore).mediaFlags(msg);
          for (const [type, flag] of mediaEntries) if (fl & flag) mediaCounts[type]++;
          if (finalMatch(msg)) {
            times.set(msg, rec.time || 0);
            records.push(msg);
          }
        }
      }
    }
    const sort = params.sort || 'newest',
      limit = params.limit ?? 200,
      offset = params.offset ?? 0;
    const scores =
      sort === 'relevant'
        ? new Map(
            records.map((r) => [
              r,
              (RCSCore as unknown as MessageCore).relevanceScore(r.text, parsed, {
                wholeWord: Boolean(params.wholeWord)
              })
            ])
          )
        : null;
    records.sort(
      (a, b) =>
        (scores ? scores.get(b)! - scores.get(a)! : 0) ||
        (sort === 'oldest' ? 1 : -1) * (times.get(a)! - times.get(b)!) ||
        a.roomId.localeCompare(b.roomId) ||
        a.id.localeCompare(b.id)
    );
    const counts = new Map();
    for (const r of records) counts.set(r.roomId, (counts.get(r.roomId) || 0) + 1);
    const page = records.slice(offset, offset + limit);
    for (const r of page)
      r.timestamp = Number.isFinite(r.timestamp) ? new Date(r.timestamp).toISOString() : '';
    return {
      owner,
      selfIdentity: identity(people[owner]),
      persistent: true,
      migrating: true,
      records: page,
      total: records.length,
      hasMore: offset + limit < records.length,
      matchedRooms: counts.size,
      mediaCounts,
      availableMediaTypes: MEDIA_TYPES.filter((t) => mediaTypes.has(t)),
      stats: {
        messages: rows.reduce((s, r) => s + r.records.length, 0),
        rooms: rows.length,
        completeRooms: rows.filter((r) => r.coverage?.complete).length,
        approxBytes: rows.reduce((s, r) => s + (r.approxBytes || 0), 0) + (identities?.approxBytes || 0)
      },
      coverage: { complete: false, dateComplete: false, unknownRooms: false, threadsVerified: false }
    };
  }
}

// A v1 room's compacted events as the raw events ingest() reads.
export function legacyEvents(row: V1Row) {
  return (row.events || [])
    .filter((e) => e?.id && !e.id.startsWith('~'))
    .map((e) => ({
      event_id: e.id,
      room_id: row.roomId,
      type: e.type,
      sender: e.sender,
      origin_server_ts: e.time,
      content: {
        body: e.body,
        ...(e.attachmentType && e.type !== 'm.sticker' ? { msgtype: 'm.' + e.attachmentType } : {}),
        ...(e.attachmentMime || e.attachmentWidth
          ? {
              info: {
                ...(e.attachmentMime ? { mimetype: e.attachmentMime } : {}),
                ...(e.attachmentWidth ? { w: e.attachmentWidth, h: e.attachmentHeight } : {})
              }
            }
          : {}),
        ...(e.attachmentPreview ? { rcs_preview_url: e.attachmentPreview } : {}),
        ...(e.replaces
          ? {
              'm.new_content': {
                body: e.body,
                ...(e.attachmentType ? { msgtype: 'm.' + e.attachmentType } : {}),
                ...(e.attachmentMime || e.attachmentWidth
                  ? {
                      info: {
                        ...(e.attachmentMime ? { mimetype: e.attachmentMime } : {}),
                        ...(e.attachmentWidth ? { w: e.attachmentWidth, h: e.attachmentHeight } : {})
                      }
                    }
                  : {}),
                ...(e.attachmentPreview ? { rcs_preview_url: e.attachmentPreview } : {})
              },
              'm.relates_to': { rel_type: 'm.replace', event_id: e.replaces }
            }
          : {}),
        ...(e.thread && e.threadRoot
          ? { 'm.relates_to': { rel_type: 'm.thread', event_id: e.threadRoot } }
          : {}),
        ...(e.redacts ? { redacts: e.redacts } : {})
      },
      ...(e.redacts ? { redacts: e.redacts } : {}),
      ...(e.redacted ? { unsigned: { redacted_because: { event_id: '$v1' } } } : {})
    }));
}
