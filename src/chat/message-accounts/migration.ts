import type { AccountRow, MetaRow, StoreName } from '../message-store/types';
import type { Accounts } from '../message-accounts';
import {
  accountsEnv,
  done,
  LAST,
  MAX_RETRY_MS,
  pause,
  request,
  RETRY_MS,
  roomRange,
  ROOM_TABLES,
  SMALL_TABLES,
  tableRange,
  TOP
} from './shared';
import type { CopyRow, CopyTask } from './shared';

export const migrationMethods = {
  // --- Shared database of earlier versions ---
  _sharedStore(this: Accounts) {
    return (this.sharedOpening ||= this._openShared().catch((error) => {
      this.sharedOpening = null;
      throw error;
    }));
  },
  async _openShared(this: Accounts) {
    if ((await this._registryGet('meta', 'shared'))?.gone) return null;
    if (!(await this._databaseExists(this.sharedName))) {
      await this._registryPut('meta', { key: 'shared', gone: true });
      return null;
    }
    this.shared = new accountsEnv.Store({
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
  },
  // Opening a missing database would create it, so a creation is rolled back.
  _databaseExists(this: Accounts, name: string) {
    return new Promise<boolean>((resolve, reject) => {
      const open = this.idb!.open(name);
      let created = false;
      open.onupgradeneeded = (event) => {
        if (event.oldVersion === 0) {
          created = true;
          open.transaction!.abort();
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
  },
  async _dropShared(this: Accounts) {
    const shared = this.shared;
    if (shared) await shared.close();
    await this._deleteDatabase(this.sharedName);
    this.shared = null;
    this.sharedOpening = Promise.resolve(null);
    await this._registryPut('meta', { key: 'shared', gone: true });
  },
  _dropSharedIfEmpty(this: Accounts) {
    return (this.dropping = this.dropping
      .catch(() => {})
      .then(async () => {
        if (this.shared && !this.shared.closed && !(await this.shared.accountsList()).length)
          await this._dropShared();
      }));
  },
  // The shared database can finish closing (its last account moved out) while another account is looked up.
  async _sharedAccounts(this: Accounts) {
    const shared = await this._sharedStore();
    try {
      return shared ? await shared.accountsList() : [];
    } catch (error) {
      if (shared!.closed) return [];
      throw error;
    }
  },
  async _removeSharedRows(this: Accounts, owner: string) {
    const shared = this.shared;
    if (!shared || shared.closed) return;
    const acc = await shared._readAccountQuick(owner);
    if (acc) {
      const tx = (await shared.transaction(
          ['accounts', ...ROOM_TABLES, ...SMALL_TABLES, 'meta'],
          'readwrite'
        ))!,
        complete = done(tx);
      shared._deleteRows(tx, acc);
      tx.objectStore('meta').delete(this._changedRange(acc.a));
      await complete;
      shared.dropProjection(owner);
    }
    await this._dropSharedIfEmpty();
  },
  _changedRange(this: Accounts, a: number) {
    return IDBKeyRange.bound('changed:' + a + ':', 'changed:' + a + ':' + LAST);
  },

  // --- Moving an account out of the shared database ---
  _scheduleCopy(this: Accounts, owner: string) {
    if (this.copies.has(owner)) return this.copies.get(owner)!.promise;
    const task: CopyTask = { cancelled: false, started: false, promise: null };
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
  },
  async _copy(this: Accounts, owner: string, task: CopyTask) {
    const entry = await this._registryGet('accounts', owner);
    if (entry?.state !== 'copying' || entry.retryAt! > Date.now()) return;
    const shared = this.shared!,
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
        error: String((error as { message?: string } | null)?.message || error).slice(0, 200),
        retryAt: Date.now() + Math.min(MAX_RETRY_MS, RETRY_MS * 2 ** (attempts - 1))
      }).catch(() => {});
      // Out of space, or a copy that does not match: give the space back and start over next time.
      if (
        (error as { mismatch?: boolean; name?: string } | null)?.mismatch ||
        (error as { mismatch?: boolean; name?: string } | null)?.name === 'QuotaExceededError'
      )
        await this._deleteOwn(owner).catch(() => {});
    }
  },
  async _copyTables(
    this: Accounts,
    shared: RCSMessageStoreInstance,
    target: RCSMessageStoreInstance,
    a: number,
    task: CopyTask
  ) {
    const saved = await request<MetaRow | undefined>(
      (await target.transaction('meta', 'readonly'))!.objectStore('meta').get('copy')
    );
    for (const name of ROOM_TABLES) {
      if (
        saved &&
        ROOM_TABLES.indexOf(saved.table as (typeof ROOM_TABLES)[number]) > ROOM_TABLES.indexOf(name)
      )
        continue;
      let after: unknown[] | null | undefined = saved?.table === name ? saved.after : null;
      while (!task.cancelled) {
        const read = (await shared.transaction(name, 'readonly'))!;
        const rows: CopyRow[] = await request<CopyRow[]>(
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
        const tx = (await target.transaction([name, 'meta'], 'readwrite'))!,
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
  },
  async _copyRoom(
    this: Accounts,
    shared: RCSMessageStoreInstance,
    target: RCSMessageStoreInstance,
    a: number,
    n: number
  ) {
    for (const name of ROOM_TABLES) {
      const range = roomRange(a, n);
      const wipe = (await target.transaction(name, 'readwrite'))!,
        wiped = done(wipe);
      wipe.objectStore(name).delete(range);
      await wiped;
      let after: string | null = null;
      while (true) {
        const read = (await shared.transaction(name, 'readonly'))!;
        const rows: CopyRow[] = await request<CopyRow[]>(
          read
            .objectStore(name)
            .getAll(
              after ? IDBKeyRange.bound([a, n, after], [a, n, LAST], true, false) : range,
              this.batchRows
            )
        );
        if (!rows.length) break;
        const tx = (await target.transaction(name, 'readwrite'))!,
          complete = done(tx),
          store = tx.objectStore(name);
        for (const row of rows) store.put(row);
        await complete;
        after = rows[rows.length - 1].e;
        if (rows.length < this.batchRows) break;
      }
      this.onWorking?.({ owner: target.owner });
    }
  },
  // Copies rooms marked changed; returns false once at most `limit` were left to do.
  async _copyChanged(
    this: Accounts,
    shared: RCSMessageStoreInstance,
    target: RCSMessageStoreInstance,
    a: number,
    task: CopyTask,
    limit: number
  ) {
    const marks = await request<MetaRow[]>(
      (await shared.transaction('meta', 'readonly'))!.objectStore('meta').getAll(this._changedRange(a))
    );
    if (marks.length <= limit) return false;
    for (const mark of marks) {
      if (task.cancelled) return false;
      await this._copyRoom(shared, target, a, mark.n!);
      // A newer change keeps its mark.
      const tx = (await shared.transaction('meta', 'readwrite'))!,
        complete = done(tx),
        store = tx.objectStore('meta');
      const now = await request<MetaRow | undefined>(store.get(mark.key));
      if (now?.stamp === mark.stamp) store.delete(mark.key);
      await complete;
    }
    return true;
  },
  // Under the account's write lock, so the source cannot change: the last rooms, the small tables, the check, the switch.
  async _finishCopy(
    this: Accounts,
    owner: string,
    task: CopyTask,
    shared: RCSMessageStoreInstance,
    target: RCSMessageStoreInstance,
    a: number
  ) {
    if (task.cancelled) return;
    const marks = await request<MetaRow[]>(
      (await shared.transaction('meta', 'readonly'))!.objectStore('meta').getAll(this._changedRange(a))
    );
    for (const mark of marks) await this._copyRoom(shared, target, a, mark.n!);
    if (task.cancelled) return;
    const read = (await shared.transaction(['accounts', ...SMALL_TABLES], 'readonly'))!;
    const [acc, ...small] = await Promise.all([
      request<AccountRow>(read.objectStore('accounts').get(owner)),
      ...SMALL_TABLES.map((name) => request<unknown[]>(read.objectStore(name).getAll(tableRange(name, a))))
    ]);
    const tx = (await target.transaction(['accounts', ...SMALL_TABLES, 'meta'], 'readwrite'))!,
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
    const names: StoreName[] = [...ROOM_TABLES, ...SMALL_TABLES];
    const from = (await shared.transaction(names, 'readonly'))!,
      to = (await target.transaction(names, 'readonly'))!;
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
    const clean = (await target.transaction('meta', 'readwrite'))!,
      cleaned = done(clean);
    clean.objectStore('meta').delete('copy');
    await cleaned;
  },

  // Moves every account still in an older database, and finishes work an earlier worker left. Once per worker.
  _resumeSoon(this: Accounts) {
    if (this.persistent && !this.resuming) this.resume().catch(() => {});
  },
  resume(this: Accounts, { recheck = false }: { recheck?: boolean } = {}) {
    if (!this.persistent) return Promise.resolve();
    if (!this.resuming || recheck)
      this.resuming = (this.resuming || Promise.resolve()).catch(() => {}).then(() => this._resume(recheck));
    return this.resuming;
  },
  async _resume(this: Accounts, recheck: boolean) {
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
};
