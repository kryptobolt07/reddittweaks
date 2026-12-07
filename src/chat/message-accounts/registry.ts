import type { Accounts } from '../message-accounts';
import { accountsEnv, done, request } from './shared';
import type { RegistryEntry, RegistryMeta } from './shared';

export const registryMethods = {
  // --- Registry ---
  _registry(this: Accounts) {
    return (this.registry ||= new Promise<IDBDatabase>((resolve, reject) => {
      const open = this.idb!.open(this.registryName, 1);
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
  },
  async _registryGet(this: Accounts, table: string, key: string) {
    const db = await this._registry();
    return request(db.transaction(table, 'readonly').objectStore(table).get(key));
  },
  async _entries(this: Accounts): Promise<RegistryEntry[]> {
    const db = await this._registry();
    return request(db.transaction('accounts', 'readonly').objectStore('accounts').getAll());
  },
  // Strict durability: this record decides which database is read, and allows the other copy to be deleted.
  async _registryPut(this: Accounts, table: 'accounts' | 'meta', value: RegistryEntry | RegistryMeta) {
    const db = await this._registry(),
      tx = db.transaction(table, 'readwrite', { durability: 'strict' }),
      complete = done(tx);
    tx.objectStore(table).put(value);
    await complete;
  },
  async _registryDelete(this: Accounts, table: 'accounts' | 'meta', key: string) {
    const db = await this._registry(),
      tx = db.transaction(table, 'readwrite', { durability: 'strict' }),
      complete = done(tx);
    tx.objectStore(table).delete(key);
    await complete;
  },
  _deleteDatabase(this: Accounts, name: string) {
    return new Promise<void>((resolve, reject) => {
      const task = this.idb!.deleteDatabase(name);
      task.onsuccess = () => resolve();
      task.onerror = () => reject(task.error || Error('Message storage could not be deleted'));
    });
  },

  // --- Which database answers for an account ---
  _own(this: Accounts, owner: string) {
    let store = this.stores.get(owner);
    if (!store) {
      store = new accountsEnv.Store({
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
  },
  _route(this: Accounts, owner: string) {
    let route = this.routes.get(owner);
    if (!route) {
      route = this._resolve(owner);
      this.routes.set(owner, route);
      route.catch(() => {
        if (this.routes.get(owner) === route) this.routes.delete(owner);
      });
    }
    return route;
  },
  async _resolve(this: Accounts, owner: string) {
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
        return shared!;
      }
      // A half-made copy whose source is gone was cleared elsewhere (an older version of the extension): drop it too.
      if (entry) await this._deleteOwn(owner);
      await this._registryPut('accounts', { owner, state: 'ready' });
    }
    return this._own(owner);
  },
  _lock<T>(this: Accounts, owner: string, work: () => Promise<T>): Promise<T> {
    const barrier = this.barrier,
      run = (this.locks.get(owner) || Promise.resolve()).then(() => barrier).then(work),
      tail = run.catch(() => {});
    this.locks.set(owner, tail);
    tail.then(() => {
      if (this.locks.get(owner) === tail) this.locks.delete(owner);
    });
    return run;
  },
  async _read<T>(
    this: Accounts,
    owner: string,
    work: (store: RCSMessageStoreInstance) => Promise<T>
  ): Promise<T> {
    if (!accountsEnv.ownerOK(owner)) throw Error('Invalid account');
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
  },
  _sharedReadsDone(this: Accounts, owner: string) {
    const reads = this.sharedReads.get(owner);
    return reads ? new Promise<void>((resolve) => reads.waiters.push(resolve)) : Promise.resolve();
  },
  async _write<T>(
    this: Accounts,
    owner: string,
    work: (store: RCSMessageStoreInstance) => Promise<T>
  ): Promise<T> {
    if (!accountsEnv.ownerOK(owner)) throw Error('Invalid account');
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
};
