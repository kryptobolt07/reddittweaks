/* Read-only import of Reddit’s own chat cache database. */
import { env } from './state';
import { compactCacheEvent, publishCacheBatch } from './cache-events';
import { checkHeldRooms, owned } from './directory';
import { flushNativeCache } from './native-capture';
import { check, delay, emit, problem } from './protocol';
import type { BridgeContext, BridgeJob, CompactBatchItem, MatrixRawEvent } from './types';

// Rooms in Reddit's cache that name the account: its membership event, or a message it sent. Keys only, no bodies.
export function roomsNamingOwner(db: IDBDatabase, owner: string) {
  return new Promise<Set<string>>((resolve) => {
    const found = new Set<string>();
    let left = 0,
      tx: IDBTransaction | undefined;
    // A stalled read only means less proof.
    const timer = setTimeout(() => {
      try {
        tx?.abort();
      } catch {}
      finish();
    }, 10000);
    const finish = () => {
        clearTimeout(timer);
        resolve(found);
      },
      done = () => {
        if (!--left) finish();
      };
    try {
      const names = ['room_state', 'room_timeline'].filter((name) => db.objectStoreNames.contains(name));
      tx = db.transaction(names, 'readonly');
      // A failure here only means less proof. It must not reach Reddit's handlers, which close its database.
      tx.onabort = tx.onerror = (event) => {
        event.stopPropagation();
        finish();
      };
      const read = (
        source: IDBObjectStore | IDBIndex,
        range: IDBValidKey | IDBKeyRange | undefined,
        accept: (key: unknown[]) => boolean
      ) => {
        left++;
        const request = source.getAllKeys(range);
        request.onsuccess = () => {
          for (const key of request.result)
            if (Array.isArray(key) && accept(key)) found.add(key[0] as string);
          done();
        };
        request.onerror = (event) => {
          event.preventDefault();
          event.stopPropagation();
          done();
        };
      };
      if (names.includes('room_state'))
        read(
          tx.objectStore('room_state'),
          undefined,
          (key) => key[1] === 'm.room.member' && key[2] === owner
        );
      const timeline = tx.objectStore('room_timeline');
      if ([...timeline.indexNames].includes('room_timeline@sender_id'))
        read(timeline.index('room_timeline@sender_id'), IDBKeyRange.only(owner), () => true);
      if (!left) finish();
    } catch {
      finish();
    }
  });
}
export async function importNativeHistory(ctx: BridgeContext, job: BridgeJob) {
  // Read the verified native schema directly. Reddit's high-level loader
  // races network; its degradable store wrapper can clear DB on failure.
  // An open native database already supports a consistent readonly snapshot.
  // Its startup/network sync may remain pending; it must not gate cache reads.
  check(job);
  const db = ctx.client.store?.backend?.db;
  if (db?.name !== 'reddit-chat-store' || !db.objectStoreNames?.contains('room_timeline'))
    return { available: false, retryable: true, imported: 0 };
  let lastKey: IDBValidKey | undefined,
    imported = 0,
    scanned = 0,
    malformed = false,
    held = 0;
  const guard = () => {
    check(job);
    if (ctx.client.store?.backend?.db !== db)
      throw problem('Reddit’s local cache connection changed. Saved messages remain available; try Refresh.');
  };
  for (const id of await roomsNamingOwner(db, ctx.client.getUserId()))
    RCSChatOwnership!.confirm(ctx.client, id);
  while (true) {
    guard();
    type HistoryChunk =
      | {
          rows: Array<{ room_id?: string; content?: MatrixRawEvent }>;
          key: IDBValidKey | undefined;
          finished: boolean;
          unavailable?: false;
        }
      | { unavailable: true; rows?: never; key?: never; finished?: never };
    const chunk = await new Promise<HistoryChunk>((resolve, reject) => {
      let transaction: IDBTransaction | undefined;
      const rows: Array<{ room_id?: string; content?: MatrixRawEvent }> = [];
      let key: IDBValidKey | undefined,
        finished = false;
      const timeout = setTimeout(() => {
        try {
          transaction?.abort();
        } catch {}
        reject(problem('Reading Reddit’s local cache timed out. Saved messages remain available.'));
      }, 10000);
      try {
        transaction = db.transaction('room_timeline', 'readonly');
        // Reddit closes its entire backend when a transaction abort bubbles
        // to db.onabort. Our readonly cancellations/errors belong to this
        // importer only; never tear down the authenticated native store.
        transaction.onabort = (event) => {
          event.stopPropagation();
          clearTimeout(timeout);
          reject(transaction!.error || problem('Reddit’s local cache read was interrupted.'));
        };
        transaction.onerror = (event) => {
          event.stopPropagation();
          clearTimeout(timeout);
          reject(transaction!.error || problem('Reddit’s local cache could not be read.'));
        };
        const store = transaction.objectStore('room_timeline');
        if (JSON.stringify(store.keyPath) !== JSON.stringify(['room_id', 'scope', 'parent_id', 'seq_id'])) {
          clearTimeout(timeout);
          resolve({ unavailable: true });
          return;
        }
        const request = store.openCursor(
          lastKey === undefined ? undefined : IDBKeyRange.lowerBound(lastKey, true)
        );
        request.onsuccess = () => {
          try {
            guard();
            const cursor = request.result;
            if (!cursor) {
              finished = true;
              return;
            }
            rows.push(cursor.value);
            key = cursor.primaryKey;
            if (rows.length < 200) cursor.continue();
          } catch (error) {
            reject(error);
            transaction!.abort();
          }
        };
        request.onerror = () => {
          clearTimeout(timeout);
          reject(request.error);
        };
        transaction.oncomplete = () => {
          clearTimeout(timeout);
          resolve({ rows, key, finished });
        };
      } catch (error) {
        clearTimeout(timeout);
        reject(
          (error as Error)?.name === 'InvalidStateError'
            ? problem(
                'Reddit’s local cache connection closed. Saved messages remain available; try Refresh after Reddit reconnects.'
              )
            : error
        );
      }
    });
    guard();
    if (chunk.unavailable) return { available: false, imported };
    const rooms = new Map<string, CompactBatchItem[]>();
    for (const row of chunk.rows) {
      scanned++;
      if (typeof row?.room_id !== 'string' || !row.content || typeof row.content !== 'object') {
        malformed = true;
        continue;
      }
      if (!['m.room.message', 'm.sticker', 'm.room.redaction'].includes(row.content.type)) continue;
      if (typeof row.content.event_id === 'string' && row.content.event_id.startsWith('~')) continue;
      const event = compactCacheEvent(row.content, row.room_id, ctx.client);
      if (!event) {
        malformed = true;
        continue;
      }
      if (!owned(ctx, event.room_id, [row.content])) {
        held++;
        continue;
      }
      if (!rooms.has(event.room_id)) rooms.set(event.room_id, []);
      rooms.get(event.room_id)!.push({ saved: event, signature: JSON.stringify(event) });
      imported++;
    }
    for (const [roomId, events] of rooms) publishCacheBatch(ctx, roomId, events, 'native-indexeddb');
    if (job.request!.awaitCache === true) await flushNativeCache(job as { owner: string }, guard);
    guard();
    emit(job.request!, {
      progress: { loaded: imported, scanned, label: 'Saving messages already cached by Reddit…' }
    });
    if (chunk.finished) {
      if (held && env.nativeCapture) {
        env.nativeCapture.importHeld = true;
        checkHeldRooms(env.nativeCapture);
      }
      return { available: !malformed, imported, ...(held ? { held } : {}) };
    }
    lastKey = chunk.key;
    // End each readonly transaction before yielding or extension storage work.
    await delay(0);
  }
}
