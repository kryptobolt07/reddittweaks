/* Thread visits: one IndexedDB record per account and post, so opening a post reads and writes that post only. The whole
   ledger used to be one storage value (up to 350 KB per account), rewritten on every visit, read and checked again for
   every page of a feed, and in Firefox sent to every Reddit tab's storage listeners each time. */
(() => {
  'use strict';
  if (globalThis.RTThreadVisitsStore) return;
  const DB = 'rt-thread-visits',
    STORE = 'visits',
    INDEX = 'owner_time';
  const Model = globalThis.RTThreadVisitsModel!;

  function create({
    indexedDB = globalThis.indexedDB,
    now = () => Date.now(),
    legacy = null
  }: RTThreadVisitsStoreOptions = {}): Readonly<RTThreadVisitsStore> {
    let opening: Promise<IDBDatabase> | null = null,
      migrating: Promise<void> | null = null;
    const connect = () =>
      (opening ||= new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(DB, 1);
        request.onupgradeneeded = () => {
          const store = request.result.createObjectStore(STORE, { keyPath: ['owner', 'post'] });
          store.createIndex(INDEX, ['owner', 'lastVisit']);
        };
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = db.onclose = () => {
            opening = null;
            try {
              db.close();
            } catch {}
          };
          resolve(db);
        };
        request.onerror = () => {
          opening = null;
          reject(request.error);
        };
      }));
    const done = (tx: IDBTransaction) =>
      new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    const answer = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const range = (owner: string) => globalThis.IDBKeyRange.bound([owner, -Infinity], [owner, Infinity]);
    const row = (owner: string, post: string, entry: RTThreadVisitEntry): RTThreadVisitRow => ({
      owner,
      post,
      count: entry.count,
      visits: [...entry.visits],
      lastVisit: entry.lastVisit
    });

    // Ledgers kept as one value each, by earlier builds, move here once. A failed move is tried again later.
    async function migrate(db: IDBDatabase) {
      const keys = await legacy!.keys();
      if (!keys.length) return;
      const stored = await legacy!.get(keys);
      const tx = db.transaction(STORE, 'readwrite'),
        store = tx.objectStore(STORE),
        finished = done(tx);
      for (const key of keys) {
        const owner = Model.normalizeOwner(key.slice(Model.STORAGE_PREFIX.length));
        const { posts } = Model.normalizeLedger(stored?.[key], { retentionDays: Model.UNLIMITED_RETENTION });
        for (const post of Object.keys(posts)) store.put(row(owner, post, posts[post]));
      }
      await finished;
      await legacy!.remove(keys);
    }
    async function open() {
      const db = await connect();
      if (legacy)
        await (migrating ||= migrate(db).catch((error) => {
          migrating = null;
          throw error;
        }));
      return db;
    }

    async function read(
      owner: string,
      posts: string[],
      { retentionDays = 30, visitLimit = Model.DEFAULT_VISITS_PER_POST }: RTThreadVisitLimits = {}
    ) {
      const db = await open(),
        store = db.transaction(STORE, 'readonly').objectStore(STORE),
        cutoff = Model.retentionCutoff(retentionDays, now());
      const found = await Promise.all(posts.map((post) => answer(store.get([owner, post]))));
      const entries: Record<string, RTThreadVisitEntry> = {};
      found.forEach((value, i) => {
        const entry = value && Model.normalizeEntry(value, { visitLimit, oldest: cutoff });
        if (entry) entries[posts[i]] = entry;
      });
      return entries;
    }
    // Reads, changes and writes one post inside one transaction.
    async function update<R extends RTThreadVisitWriteResult>(
      owner: string,
      post: string,
      change: (ledger: RTThreadVisitLedger) => R,
      {
        retentionDays = 30,
        visitLimit = Model.DEFAULT_VISITS_PER_POST,
        max = Model.MAX_ENTRIES_PER_OWNER
      }: RTThreadVisitLimits & { max?: number } = {}
    ): Promise<R> {
      const db = await open(),
        tx = db.transaction(STORE, 'readwrite'),
        store = tx.objectStore(STORE),
        finished = done(tx);
      const cutoff = Model.retentionCutoff(retentionDays, now());
      const known = Model.normalizeEntry(await answer(store.get([owner, post])), {
        visitLimit,
        oldest: cutoff
      });
      const result = change({ schema: 1, posts: known ? { [post]: known } : {} });
      if (result?.changed && result.entry) {
        store.put(row(owner, post, result.entry));
        if (!known) {
          const index = store.index(INDEX),
            over = (await answer(index.count(range(owner)))) - max;
          let left = over;
          if (left > 0)
            index.openKeyCursor(range(owner)).onsuccess = (event) => {
              const cursor = (event.target as IDBRequest<IDBCursor | null>).result;
              if (!cursor || left-- <= 0) return;
              store.delete(cursor.primaryKey);
              cursor.continue();
            };
        }
      }
      await finished;
      return result;
    }
    // Drops every account's posts not opened for the chosen number of days, accounts not signed in to included.
    async function prune(retentionDays = 30, isCurrent: () => boolean = () => true) {
      const cutoff = Model.retentionCutoff(retentionDays, now());
      if (!cutoff || !isCurrent()) return;
      const db = await open(),
        owners = await listOwners(db);
      if (!isCurrent()) return;
      const tx = db.transaction(STORE, 'readwrite'),
        store = tx.objectStore(STORE),
        finished = done(tx);
      for (const owner of owners) {
        store
          .index(INDEX)
          .openKeyCursor(
            globalThis.IDBKeyRange.bound([owner, -Infinity], [owner, cutoff], false, true)
          ).onsuccess = (event) => {
          const cursor = (event.target as IDBRequest<IDBCursor | null>).result;
          if (!cursor) return;
          store.delete(cursor.primaryKey);
          cursor.continue();
        };
      }
      await finished;
    }
    async function listOwners(db: IDBDatabase) {
      const index = db.transaction(STORE, 'readonly').objectStore(STORE).index(INDEX),
        owners: string[] = [];
      await new Promise<void>((resolve, reject) => {
        const request = index.openKeyCursor();
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return resolve();
          owners.push((cursor.key as string[])[0]);
          cursor.continue([(cursor.key as string[])[0], []]);
        };
      });
      return owners;
    }
    // One pass on upgrade or when the user lowers the per-post limit.
    // Use bounded transactions so normal opening/read work can interleave.
    async function trimVisits(visitLimit: number) {
      const db = await open();
      let after: [string, string] | undefined;
      while (true) {
        const tx = db.transaction(STORE, 'readwrite'),
          finished = done(tx),
          store = tx.objectStore(STORE);
        const batch: RTThreadVisitRow[] = await answer(
          store.getAll(after ? IDBKeyRange.lowerBound(after, true) : null, 256)
        );
        for (const value of batch) {
          const entry = Model.normalizeEntry(value, { visitLimit });
          if (
            entry &&
            (entry.visits.length !== value.visits?.length ||
              entry.visits.some((ts, i) => ts !== value.visits[i]) ||
              entry.lastVisit !== value.lastVisit)
          ) {
            store.put(row(value.owner, value.post, entry));
          }
        }
        await finished;
        if (batch.length < 256) return;
        after = [batch.at(-1)!.owner, batch.at(-1)!.post];
      }
    }
    async function counts() {
      const db = await open(),
        owners = await listOwners(db),
        index = db.transaction(STORE, 'readonly').objectStore(STORE).index(INDEX);
      const found = await Promise.all(owners.map((owner) => answer(index.count(range(owner)))));
      return Object.fromEntries(owners.map((owner, i) => [owner, found[i]]));
    }
    async function clear(owner?: string) {
      const db = await open(),
        tx = db.transaction(STORE, 'readwrite'),
        store = tx.objectStore(STORE),
        finished = done(tx);
      if (!owner) store.clear();
      else store.delete(globalThis.IDBKeyRange.bound([owner, ''], [owner, '￿']));
      await finished;
    }
    return Object.freeze({ read, update, prune, trimVisits, counts, clear });
  }
  globalThis.RTThreadVisitsStore = Object.freeze({ create });
})();
