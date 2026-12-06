/* One message database per Reddit account (docs/chat-history-search-spec.md). The registry lists them and holds the only
   switch that decides where an account lives: 'copying' (still the shared database), 'ready' (its own), 'deleting'. */
(() => {
  const { Store, LegacyV1Bridge, ownerOK } = RCSMessageStore;
  const request = (task) =>
    new Promise((resolve, reject) => {
      task.onsuccess = () => resolve(task.result);
      task.onerror = () => reject(task.error || Error('Message storage failed'));
    });
  const done = (tx) =>
    new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || Error('Message storage failed'));
    });
  const pause = (ms) =>
    ms > 0 && typeof setTimeout === 'function'
      ? new Promise((resolve) => setTimeout(resolve, ms))
      : Promise.resolve();
  const TOP = Number.MAX_SAFE_INTEGER,
    LAST = '￿';
  const RETRY_MS = 30 * 60000,
    MAX_RETRY_MS = 24 * 3600000;
  const ROOM_TABLES = ['msgs', 'rels'],
    SMALL_TABLES = ['rooms', 'spans', 'people'];
  const tableRange = (name, a) =>
    name === 'rooms'
      ? IDBKeyRange.bound([a, 0], [a, TOP])
      : name === 'spans'
        ? IDBKeyRange.bound([a], [a, TOP, LAST, TOP])
        : name === 'people'
          ? IDBKeyRange.bound([a, ''], [a, LAST])
          : IDBKeyRange.bound([a], [a, TOP, LAST]);
  const roomRange = (a, n) => IDBKeyRange.bound([a, n, ''], [a, n, LAST]);

  class Accounts {
    constructor({
      indexedDB = globalThis.indexedDB,
      registryName = 'rcs-chat-accounts',
      prefix = 'rcs-chat-v3:',
      sharedName = 'rcs-chat-v2',
      legacyName = 'rcs-messages-v1',
      onStatsDelta = null,
      onWorking = null,
      copyDelay = 0,
      batchRows = 1000
    } = {}) {
      this.idb = indexedDB;
      this.persistent = Boolean(indexedDB);
      this.registryName = registryName;
      this.prefix = prefix;
      this.sharedName = sharedName;
      this.onStatsDelta = onStatsDelta;
      this.onWorking = onWorking;
      this.copyDelay = copyDelay;
      this.batchRows = batchRows;
      this.legacy = this.persistent && legacyName ? new LegacyV1Bridge(indexedDB, legacyName) : null;
      this.writeEpoch = 0;
      this.keepProjection = (owner) => this.searchOwner === owner;
      this.routes = new Map(); // owner -> Promise<Store> that answers for the account now
      this.stores = new Map(); // owner -> its own Store
      this.locks = new Map(); // owner -> tail of its write queue
      this.copies = new Map(); // owner -> running or waiting copy
      this.copyQueue = Promise.resolve();
      this.sharedReads = new Map(); // owner -> {count, waiters}
      this.shared = null;
      this.sharedOpening = null;
      this.barrier = Promise.resolve();
      this.resuming = null;
      this.dropping = Promise.resolve();
      this.cleared = 0; // counts Clear-all runs, so background work started before one stops
    }
    databaseName(owner) {
      return this.prefix + owner;
    }

    // --- Registry ---
    _registry() {
      return (this.registry ||= new Promise((resolve, reject) => {
        const open = this.idb.open(this.registryName, 1);
        open.onupgradeneeded = () => {
          open.result.createObjectStore('accounts', { keyPath: 'owner' });
          open.result.createObjectStore('meta', { keyPath: 'key' });
        };
        open.onsuccess = () => {
          const db = open.result;
          db.onclose = db.onversionchange = () => {
            this.registry = null;
            try {
              db.close();
            } catch {}
          };
          resolve(db);
        };
        open.onerror = () => reject(open.error);
      }).catch((error) => {
        this.registry = null;
        throw error;
      }));
    }
    async _registryGet(table, key) {
      const db = await this._registry();
      return request(db.transaction(table, 'readonly').objectStore(table).get(key));
    }
    async _entries() {
      const db = await this._registry();
      return request(db.transaction('accounts', 'readonly').objectStore('accounts').getAll());
    }
    // Strict durability: this record decides which database is read, and allows the other copy to be deleted.
    async _registryPut(table, value) {
      const db = await this._registry(),
        tx = db.transaction(table, 'readwrite', { durability: 'strict' }),
        complete = done(tx);
      tx.objectStore(table).put(value);
      await complete;
    }
    async _registryDelete(table, key) {
      const db = await this._registry(),
        tx = db.transaction(table, 'readwrite', { durability: 'strict' }),
        complete = done(tx);
      tx.objectStore(table).delete(key);
      await complete;
    }
    _deleteDatabase(name) {
      return new Promise((resolve, reject) => {
        const task = this.idb.deleteDatabase(name);
        task.onsuccess = () => resolve();
        task.onerror = () => reject(task.error || Error('Message storage could not be deleted'));
      });
    }

    // --- Shared database of earlier versions ---
    _sharedStore() {
      return (this.sharedOpening ||= this._openShared().catch((error) => {
        this.sharedOpening = null;
        throw error;
      }));
    }
    async _openShared() {
      if ((await this._registryGet('meta', 'shared'))?.gone) return null;
      if (!(await this._databaseExists(this.sharedName))) {
        await this._registryPut('meta', { key: 'shared', gone: true });
        return null;
      }
      this.shared = new Store({
        indexedDB: this.idb,
        name: this.sharedName,
        legacyName: null,
        legacy: this.legacy,
        migrateLegacy: false,
        trackChanges: true,
        onStatsDelta: this.onStatsDelta,
        keepProjection: this.keepProjection
      });
      return this.shared;
    }
    // Opening a missing database would create it, so a creation is rolled back.
    _databaseExists(name) {
      return new Promise((resolve, reject) => {
        const open = this.idb.open(name);
        let created = false;
        open.onupgradeneeded = (event) => {
          if (event.oldVersion === 0) {
            created = true;
            open.transaction.abort();
          }
        };
        open.onsuccess = () => {
          open.result.close();
          resolve(true);
        };
        open.onerror = (event) => {
          if (created) {
            event.preventDefault?.();
            resolve(false);
          } else reject(open.error);
        };
        open.onblocked = () => reject(Error('Message database blocked'));
      });
    }
    async _dropShared() {
      const shared = this.shared;
      if (shared) await shared.close();
      await this._deleteDatabase(this.sharedName);
      this.shared = null;
      this.sharedOpening = Promise.resolve(null);
      await this._registryPut('meta', { key: 'shared', gone: true });
    }
    _dropSharedIfEmpty() {
      return (this.dropping = this.dropping
        .catch(() => {})
        .then(async () => {
          if (this.shared && !this.shared.closed && !(await this.shared.accountsList()).length)
            await this._dropShared();
        }));
    }
    // The shared database can finish closing (its last account moved out) while another account is looked up.
    async _sharedAccounts() {
      const shared = await this._sharedStore();
      try {
        return shared ? await shared.accountsList() : [];
      } catch (error) {
        if (shared.closed) return [];
        throw error;
      }
    }
    async _removeSharedRows(owner) {
      const shared = this.shared;
      if (!shared || shared.closed) return;
      const acc = await shared._readAccountQuick(owner);
      if (acc) {
        const tx = await shared.transaction(
            ['accounts', ...ROOM_TABLES, ...SMALL_TABLES, 'meta'],
            'readwrite'
          ),
          complete = done(tx);
        shared._deleteRows(tx, acc);
        tx.objectStore('meta').delete(this._changedRange(acc.a));
        await complete;
        shared.dropProjection(owner);
      }
      await this._dropSharedIfEmpty();
    }
    _changedRange(a) {
      return IDBKeyRange.bound('changed:' + a + ':', 'changed:' + a + ':' + LAST);
    }

    // --- Which database answers for an account ---
    _own(owner) {
      let store = this.stores.get(owner);
      if (!store) {
        store = new Store({
          indexedDB: this.idb,
          name: this.databaseName(owner),
          owner,
          legacyName: null,
          legacy: this.legacy || undefined,
          onStatsDelta: this.onStatsDelta,
          keepProjection: this.keepProjection
        });
        this.stores.set(owner, store);
      }
      return store;
    }
    _route(owner) {
      let route = this.routes.get(owner);
      if (!route) {
        route = this._resolve(owner);
        this.routes.set(owner, route);
        route.catch(() => {
          if (this.routes.get(owner) === route) this.routes.delete(owner);
        });
      }
      return route;
    }
    async _resolve(owner) {
      if (!this.persistent) return this._own(owner);
      let entry = await this._registryGet('accounts', owner);
      if (entry?.state === 'deleting') {
        await this._erase(owner);
        entry = undefined;
      }
      if (entry?.state !== 'ready') {
        const shared = await this._sharedStore();
        if ((await this._sharedAccounts()).some((acc) => acc.owner === owner)) {
          if (!entry) await this._registryPut('accounts', (entry = { owner, state: 'copying' }));
          this._scheduleCopy(owner);
          return shared;
        }
        // A half-made copy whose source is gone was cleared elsewhere (an older version of the extension): drop it too.
        if (entry) await this._deleteOwn(owner);
        await this._registryPut('accounts', { owner, state: 'ready' });
      }
      return this._own(owner);
    }
    _lock(owner, work) {
      const barrier = this.barrier,
        run = (this.locks.get(owner) || Promise.resolve()).then(() => barrier).then(work),
        tail = run.catch(() => {});
      this.locks.set(owner, tail);
      tail.then(() => {
        if (this.locks.get(owner) === tail) this.locks.delete(owner);
      });
      return run;
    }
    async _read(owner, work) {
      if (!ownerOK(owner)) throw Error('Invalid account');
      await this.barrier;
      this._resumeSoon();
      while (true) {
        const route = this._route(owner),
          store = await route;
        // The account moved, or was cleared, while this read waited.
        if (this.routes.get(owner) !== route) continue;
        if (store !== this.shared) return work(store);
        // The shared rows stay until every read that started on them has finished.
        let reads = this.sharedReads.get(owner);
        if (!reads) this.sharedReads.set(owner, (reads = { count: 0, waiters: [] }));
        reads.count++;
        try {
          return await work(store);
        } finally {
          if (!--reads.count) {
            this.sharedReads.delete(owner);
            for (const resolve of reads.waiters) resolve();
          }
        }
      }
    }
    _sharedReadsDone(owner) {
      const reads = this.sharedReads.get(owner);
      return reads ? new Promise((resolve) => reads.waiters.push(resolve)) : Promise.resolve();
    }
    async _write(owner, work) {
      if (!ownerOK(owner)) throw Error('Invalid account');
      this._resumeSoon();
      return this._lock(owner, async () => {
        const store = await this._route(owner);
        this.writeEpoch++;
        try {
          return await work(store);
        } finally {
          this.writeEpoch++;
        }
      });
    }

    // --- Moving an account out of the shared database ---
    _scheduleCopy(owner) {
      if (this.copies.has(owner)) return this.copies.get(owner).promise;
      const task = { cancelled: false, started: false, promise: null };
      this.copies.set(owner, task);
      task.promise = this.copyQueue = this.copyQueue
        .then(() => pause(this.copyDelay))
        .then(async () => {
          if (task.cancelled) return;
          task.started = true;
          await this._copy(owner, task);
        })
        .catch(() => {})
        .finally(() => {
          if (this.copies.get(owner) === task) this.copies.delete(owner);
        });
      return task.promise;
    }
    async _copy(owner, task) {
      const entry = await this._registryGet('accounts', owner);
      if (entry?.state !== 'copying' || entry.retryAt > Date.now()) return;
      const shared = this.shared,
        target = this._own(owner);
      try {
        const acc = await shared._readAccountQuick(owner);
        if (!acc) return;
        const a = acc.a;
        await this._copyTables(shared, target, a, task);
        // Rooms written since they were copied are copied again, a few rounds without holding up new messages.
        for (let round = 0; round < 8 && !task.cancelled; round++)
          if (!(await this._copyChanged(shared, target, a, task, 20))) break;
        // Checked and entered without a gap: clear() cancels first and then waits for this task.
        if (task.cancelled) return;
        await this._lock(owner, () => this._finishCopy(owner, task, shared, target, a));
        if (task.cancelled || (await this._registryGet('accounts', owner))?.state !== 'ready') return;
        await this._sharedReadsDone(owner);
        await this._removeSharedRows(owner);
      } catch (error) {
        if (task.cancelled) return;
        const current = await this._registryGet('accounts', owner).catch(() => null);
        // Only the removal of the old rows was cut short: the next resume finishes it.
        if (current?.state !== 'copying') return;
        const attempts = (current.attempts || 0) + 1;
        await this._registryPut('accounts', {
          ...current,
          attempts,
          error: String(error?.message || error).slice(0, 200),
          retryAt: Date.now() + Math.min(MAX_RETRY_MS, RETRY_MS * 2 ** (attempts - 1))
        }).catch(() => {});
        // Out of space, or a copy that does not match: give the space back and start over next time.
        if (error?.mismatch || error?.name === 'QuotaExceededError')
          await this._deleteOwn(owner).catch(() => {});
      }
    }
    async _copyTables(shared, target, a, task) {
      const saved = await request(
        (await target.transaction('meta', 'readonly')).objectStore('meta').get('copy')
      );
      for (const name of ROOM_TABLES) {
        if (saved && ROOM_TABLES.indexOf(saved.table) > ROOM_TABLES.indexOf(name)) continue;
        let after = saved?.table === name ? saved.after : null;
        while (!task.cancelled) {
          const read = await shared.transaction(name, 'readonly');
          const rows = await request(
            read
              .objectStore(name)
              .getAll(
                after ? IDBKeyRange.bound(after, [a, TOP, LAST], true, false) : tableRange(name, a),
                this.batchRows
              )
          );
          if (!rows.length) break;
          const last = rows[rows.length - 1];
          after = [a, last.n, last.e];
          // The position is saved with the rows, so an interrupted copy continues exactly here.
          const tx = await target.transaction([name, 'meta'], 'readwrite'),
            complete = done(tx),
            store = tx.objectStore(name);
          for (const row of rows) store.put(row);
          tx.objectStore('meta').put({ key: 'copy', table: name, after });
          await complete;
          this.onWorking?.({ owner: target.owner });
          if (rows.length < this.batchRows) break;
        }
        if (task.cancelled) return;
      }
    }
    async _copyRoom(shared, target, a, n) {
      for (const name of ROOM_TABLES) {
        const range = roomRange(a, n);
        const wipe = await target.transaction(name, 'readwrite'),
          wiped = done(wipe);
        wipe.objectStore(name).delete(range);
        await wiped;
        let after = null;
        while (true) {
          const read = await shared.transaction(name, 'readonly');
          const rows = await request(
            read
              .objectStore(name)
              .getAll(
                after ? IDBKeyRange.bound([a, n, after], [a, n, LAST], true, false) : range,
                this.batchRows
              )
          );
          if (!rows.length) break;
          const tx = await target.transaction(name, 'readwrite'),
            complete = done(tx),
            store = tx.objectStore(name);
          for (const row of rows) store.put(row);
          await complete;
          after = rows[rows.length - 1].e;
          if (rows.length < this.batchRows) break;
        }
        this.onWorking?.({ owner: target.owner });
      }
    }
    // Copies rooms marked changed; returns false once at most `limit` were left to do.
    async _copyChanged(shared, target, a, task, limit) {
      const marks = await request(
        (await shared.transaction('meta', 'readonly')).objectStore('meta').getAll(this._changedRange(a))
      );
      if (marks.length <= limit) return false;
      for (const mark of marks) {
        if (task.cancelled) return false;
        await this._copyRoom(shared, target, a, mark.n);
        // A newer change keeps its mark.
        const tx = await shared.transaction('meta', 'readwrite'),
          complete = done(tx),
          store = tx.objectStore('meta');
        const now = await request(store.get(mark.key));
        if (now?.stamp === mark.stamp) store.delete(mark.key);
        await complete;
      }
      return true;
    }
    // Under the account's write lock, so the source cannot change: the last rooms, the small tables, the check, the switch.
    async _finishCopy(owner, task, shared, target, a) {
      if (task.cancelled) return;
      const marks = await request(
        (await shared.transaction('meta', 'readonly')).objectStore('meta').getAll(this._changedRange(a))
      );
      for (const mark of marks) await this._copyRoom(shared, target, a, mark.n);
      if (task.cancelled) return;
      const read = await shared.transaction(['accounts', ...SMALL_TABLES], 'readonly');
      const [acc, ...small] = await Promise.all([
        request(read.objectStore('accounts').get(owner)),
        ...SMALL_TABLES.map((name) => request(read.objectStore(name).getAll(tableRange(name, a))))
      ]);
      const tx = await target.transaction(['accounts', ...SMALL_TABLES, 'meta'], 'readwrite'),
        complete = done(tx);
      tx.objectStore('accounts').clear();
      tx.objectStore('accounts').put(acc);
      SMALL_TABLES.forEach((name, i) => {
        const store = tx.objectStore(name);
        store.clear();
        for (const row of small[i]) store.put(row);
      });
      tx.objectStore('meta').put({ key: 'nextAccount', value: a });
      await complete;
      const names = [...ROOM_TABLES, ...SMALL_TABLES];
      const from = await shared.transaction(names, 'readonly'),
        to = await target.transaction(names, 'readonly');
      const [before, after] = await Promise.all([
        Promise.all(names.map((name) => request(from.objectStore(name).count(tableRange(name, a))))),
        Promise.all(names.map((name) => request(to.objectStore(name).count())))
      ]);
      if (before.some((count, i) => count !== after[i]))
        throw Object.assign(Error('Copied messages do not match'), { mismatch: true });
      if (task.cancelled) return;
      await this._registryPut('accounts', { owner, state: 'ready' });
      // Ordinals are unchanged, so the search projection already in memory carries over.
      const warm = shared.projections.get(owner);
      target.dropProjection(owner);
      if (warm) target.projections.set(owner, warm);
      this.routes.set(owner, Promise.resolve(target));
      const clean = await target.transaction('meta', 'readwrite'),
        cleaned = done(clean);
      clean.objectStore('meta').delete('copy');
      await cleaned;
    }

    // Moves every account still in an older database, and finishes work an earlier worker left. Once per worker.
    _resumeSoon() {
      if (this.persistent && !this.resuming) this.resume().catch(() => {});
    }
    resume({ recheck = false } = {}) {
      if (!this.persistent) return Promise.resolve();
      if (!this.resuming || recheck)
        this.resuming = (this.resuming || Promise.resolve())
          .catch(() => {})
          .then(() => this._resume(recheck));
      return this.resuming;
    }
    async _resume(recheck) {
      await this.barrier;
      const run = this.cleared,
        stale = () => this.cleared !== run;
      // After an update or reload an older version may have recreated the shared database, or written to it without
      // marking what changed: look again, and start unfinished copies over.
      if (recheck && !this.shared) {
        await this._registryDelete('meta', 'shared');
        this.sharedOpening = null;
      }
      for (const entry of await this._entries()) {
        if (stale()) return;
        if (entry.state === 'deleting')
          await this._lock(entry.owner, async () => {
            if ((await this._registryGet('accounts', entry.owner))?.state === 'deleting')
              await this._erase(entry.owner);
          });
        else if (recheck && entry.state === 'copying') {
          await this._stopCopy(entry.owner);
          await this._deleteOwn(entry.owner);
        }
      }
      const shared = await this._sharedStore();
      if (shared) {
        for (const { owner } of await this._sharedAccounts()) {
          if (stale()) return;
          const store = await this._route(owner);
          if (store === shared) this._scheduleCopy(owner);
          // Left by an interrupted removal, or saved by an older version after the move. Its own database wins; anything
          // newer is read from Reddit again because its coverage spans do not include it.
          else if (!this.copies.has(owner)) await this._lock(owner, () => this._removeSharedRows(owner));
        }
        await this.copyQueue;
        if (!stale()) await this._dropSharedIfEmpty();
      }
      if (this.legacy && (await this.legacy.probe()))
        for (const owner of await this.legacy.owners()) {
          if (stale()) return;
          this.onWorking?.({ owner });
          const store = await this._route(owner);
          if (store !== this.shared)
            await store.ensureMigration(owner, { onBatch: () => this.onWorking?.({ owner }) });
        }
    }

    // --- Delete ---
    async _deleteOwn(owner) {
      const store = this.stores.get(owner);
      this.stores.delete(owner);
      if (store) await store.close();
      await this._deleteDatabase(this.databaseName(owner));
    }
    async _erase(owner) {
      const shared = await this._sharedStore();
      if (shared) await this._removeSharedRows(owner);
      if (this.legacy && (await this.legacy.probe())) await this.legacy.clearOwner(owner);
      await this._deleteOwn(owner);
      await this._registryDelete('accounts', owner);
    }
    async clear(owner) {
      if (!owner) return this._clearAll();
      if (!ownerOK(owner)) throw Error('Invalid account');
      if (!this.persistent) {
        const store = this.stores.get(owner);
        this.writeEpoch++;
        await store?.clear(owner);
        this.onStatsDelta?.({ owner, removed: true });
        return;
      }
      await this._stopCopy(owner);
      await this._lock(owner, async () => {
        this.writeEpoch++;
        try {
          // Recorded first: a deletion cut short is finished before the account is read again.
          await this._registryPut('accounts', { owner, state: 'deleting' });
          this.routes.delete(owner);
          await this._erase(owner);
          this.routes.delete(owner);
        } finally {
          this.writeEpoch++;
        }
      });
      this.onStatsDelta?.({ owner, removed: true });
    }
    async _stopCopy(owner) {
      const task = this.copies.get(owner);
      if (!task) return;
      task.cancelled = true;
      if (task.started) await task.promise;
      else this.copies.delete(owner);
    }
    async _clearAll() {
      let release;
      const before = this.barrier;
      this.barrier = new Promise((resolve) => {
        release = resolve;
      });
      // Taken in one step with the barrier: work that joins a queue from here on waits for this clear, so waiting for it
      // in turn would never end.
      const ahead = [...this.locks.values()];
      for (const task of this.copies.values()) task.cancelled = true;
      this.writeEpoch++;
      this.cleared++;
      try {
        await before;
        await Promise.all([...this.copies.keys()].map((owner) => this._stopCopy(owner)));
        await Promise.all(ahead);
        await Promise.allSettled(this.routes.values());
        if (!this.persistent) {
          for (const store of this.stores.values()) await store.clear();
          return;
        }
        const owners = new Set([
          ...(await this._entries()).map((entry) => entry.owner),
          ...this.stores.keys()
        ]);
        for (const owner of owners) await this._registryPut('accounts', { owner, state: 'deleting' });
        this.routes.clear();
        await this._dropShared();
        await this.legacy?.closeAndDelete();
        // A database the registry does not know (a registry the browser lost) is found by its name.
        for (const item of (await (async () => this.idb.databases?.())().catch(() => [])) || [])
          if (item.name?.startsWith(this.prefix)) owners.add(item.name.slice(this.prefix.length));
        for (const owner of owners) {
          await this._deleteOwn(owner);
          await this._registryDelete('accounts', owner);
        }
        this.routes.clear();
      } finally {
        this.writeEpoch++;
        release();
      }
      this.onStatsDelta?.({ clearAll: true });
    }

    // --- Per-account list for the popup ---
    async accounts() {
      await this.barrier;
      this._resumeSoon();
      let owners;
      if (!this.persistent) owners = new Set(this.stores.keys());
      else {
        owners = new Set(
          (await this._entries()).filter((entry) => entry.state !== 'deleting').map((entry) => entry.owner)
        );
        for (const acc of await this._sharedAccounts()) owners.add(acc.owner);
        if (this.legacy && (await this.legacy.probe()))
          for (const owner of await this.legacy.owners()) owners.add(owner);
      }
      const list = [];
      for (const owner of owners)
        if (ownerOK(owner)) {
          const { stats, nativeImportComplete } = await this.stats(owner),
            waiting = Boolean(
              this.persistent &&
                this.legacy &&
                (await this.legacy.probe()) &&
                (await this.legacy.hasOwner(owner))
            );
          if (stats.messages || stats.rooms || stats.approxBytes || nativeImportComplete || waiting)
            list.push({
              owner,
              ...(await this._read(owner, (store) => store.person(owner))),
              stats: {
                messages: stats.messages,
                rooms: stats.rooms,
                completeRooms: stats.completeRooms,
                approxBytes: stats.approxBytes
              }
            });
        }
      return list;
    }

    // --- Same calls as one Store, for the account named in each ---
    ingest(batch) {
      return this._write(batch?.owner, (store) => store.ingest(batch));
    }
    rememberDimensions(batch) {
      return this._write(batch?.owner, (store) => store.rememberDimensions(batch));
    }
    markInaccessible(owner, roomId, status) {
      return this._write(owner, (store) => store.markInaccessible(owner, roomId, status));
    }
    updateHeads(owner, heads) {
      return this._write(owner, (store) => store.updateHeads(owner, heads));
    }
    importState(owner, mark = false) {
      return mark
        ? this._write(owner, (store) => store.importState(owner, true))
        : this._read(owner, (store) => store.importState(owner));
    }
    coverage(owner, roomIds) {
      return this._read(owner, (store) => store.coverage(owner, roomIds));
    }
    rememberSearchOwner(owner) {
      const previous = this.searchOwner;
      if (previous === owner || !ownerOK(owner)) return;
      this.searchOwner = owner;
      // In-flight readers can finish with their snapshots. A late cold build
      // checks keepProjection before retaining itself.
      this.stores.get(previous)?.projections.delete(previous);
      this.shared?.projections.delete(previous);
    }
    search(owner, params, directory) {
      this.rememberSearchOwner(owner);
      return this._read(owner, (store) => store.search(owner, params, directory));
    }
    searchCount(owner, params, directory) {
      this.rememberSearchOwner(owner);
      return this._read(owner, (store) => store.searchCount(owner, params, directory));
    }
    messageBodies(owner, ids) {
      return this._read(owner, (store) => store.messageBodies(owner, ids));
    }
    room(owner, roomId, directory, options) {
      return this._read(owner, (store) => store.room(owner, roomId, directory, options));
    }
    summaries(owner, options) {
      return this._read(owner, (store) => store.summaries(owner, options));
    }
    stats(owner, options = { committed: true }) {
      return this._read(owner, (store) => store.stats(owner, options));
    }
    // Closes every connection (tests and shutdown); nothing is deleted.
    async close() {
      for (const task of this.copies.values()) task.cancelled = true;
      await this.copyQueue;
      await this.resuming?.catch(() => {});
      for (const store of [...this.stores.values(), this.shared]) await store?.close();
      try {
        (await this.legacy?.dbPromise)?.close();
      } catch {}
      try {
        (await this.registry)?.close();
      } catch {}
    }
  }
  globalThis.RCSMessageAccounts = Object.freeze({ Accounts });
})();
