import type { Accounts } from '../message-accounts';
import { accountsEnv } from './shared';

export const deleteMethods = {
  // --- Delete ---
  async _deleteOwn(this: Accounts, owner: string) {
    const store = this.stores.get(owner);
    this.stores.delete(owner);
    if (store) await store.close();
    await this._deleteDatabase(this.databaseName(owner));
  },
  async _erase(this: Accounts, owner: string) {
    const shared = await this._sharedStore();
    if (shared) await this._removeSharedRows(owner);
    if (this.legacy && (await this.legacy.probe())) await this.legacy.clearOwner(owner);
    await this._deleteOwn(owner);
    await this._registryDelete('accounts', owner);
  },
  async clear(this: Accounts, owner?: string) {
    if (!owner) return this._clearAll();
    if (!accountsEnv.ownerOK(owner)) throw Error('Invalid account');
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
  },
  async _stopCopy(this: Accounts, owner: string) {
    const task = this.copies.get(owner);
    if (!task) return;
    task.cancelled = true;
    if (task.started) await task.promise;
    else this.copies.delete(owner);
  },
  async _clearAll(this: Accounts) {
    let release!: () => void;
    const before = this.barrier;
    this.barrier = new Promise<void>((resolve) => {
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
      const owners = new Set([...(await this._entries()).map((entry) => entry.owner), ...this.stores.keys()]);
      for (const owner of owners) await this._registryPut('accounts', { owner, state: 'deleting' });
      this.routes.clear();
      await this._dropShared();
      await this.legacy?.closeAndDelete();
      // A database the registry does not know (a registry the browser lost) is found by its name.
      for (const item of (await (async () => this.idb!.databases?.())().catch(() => [])) || [])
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
  },

  // --- Per-account list for the popup ---
  async accounts(this: Accounts) {
    await this.barrier;
    this._resumeSoon();
    let owners: Set<string>;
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
      if (accountsEnv.ownerOK(owner)) {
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
};
