import { meaningfulName } from './event-records';
import type { AccountRow, StoreName } from './types';
import type { StoreTx } from './internal-types';
import { request, done } from './storage-helpers';
import { messageStoreEnv } from './validators';
import type { Store } from '../message-store';

export const accountStorageMethods = {
  // One account's rows only. The caller's transaction covers every store these touch.
  _deleteRows(this: Store, tx: StoreTx, acc: AccountRow | undefined) {
    if (!acc) return;
    const a = acc.a,
      owner = acc.owner;
    if (tx) {
      const delRange = (storeName: StoreName, upper: unknown[]) =>
        tx.objectStore(storeName).delete(IDBKeyRange.bound([a], upper));
      delRange('rooms', [a, Number.MAX_SAFE_INTEGER]);
      delRange('msgs', [a, Number.MAX_SAFE_INTEGER, '\uffff']);
      delRange('rels', [a, Number.MAX_SAFE_INTEGER, '\uffff']);
      delRange('spans', [a, Number.MAX_SAFE_INTEGER, '\uffff', Number.MAX_SAFE_INTEGER]);
      delRange('people', [a, '\uffff']);
      tx.objectStore('accounts').delete(owner);
    } else {
      this.mem.accounts.delete(owner);
      for (const [k, v] of this.mem.rooms) if (v.a === a) this.mem.rooms.delete(k);
      for (const k of this.mem.roomsById.keys()) if (k.startsWith(a + '\0')) this.mem.roomsById.delete(k);
      for (const [k, v] of this.mem.msgs) if (v.a === a) this.mem.msgs.delete(k);
      for (const [k, v] of this.mem.rels) if (v.a === a) this.mem.rels.delete(k);
      for (const k of this.mem.relsByTarget.keys())
        if (k.startsWith(a + '\0')) this.mem.relsByTarget.delete(k);
      for (const [k, v] of this.mem.spans) if (v.a === a) this.mem.spans.delete(k);
      for (const [k, v] of this.mem.people) if (v.a === a) this.mem.people.delete(k);
    }
  },

  async accountsList(this: Store): Promise<AccountRow[]> {
    const tx = await this.transaction('accounts', 'readonly');
    return tx ? request(tx.objectStore('accounts').getAll()) : [...this.mem.accounts.values()];
  },
  // The account's own saved profile: only used to label it in the popup.
  async person(this: Store, owner: string) {
    const tx = await this.transaction(['accounts', 'people'], 'readonly'),
      acc = await this._getAccount(tx, owner);
    const person = acc && (await this._getPerson(tx, acc.a, owner));
    return {
      name: person && person.name !== 'You' ? meaningfulName(person.name) : '',
      avatar: person?.avatar || ''
    };
  },

  async clear(this: Store, owner?: string) {
    if (owner && !messageStoreEnv.ownerOK(owner)) throw Error('Invalid account');
    await this.queue;
    this.dropProjection(owner || null);
    const tx = await this.transaction(['accounts', 'rooms', 'msgs', 'rels', 'spans', 'people'], 'readwrite'),
      completion = tx ? done(tx) : null;
    try {
      if (!owner) {
        if (tx) {
          for (const storeName of ['accounts', 'rooms', 'msgs', 'rels', 'spans', 'people'])
            tx.objectStore(storeName).clear();
        } else {
          for (const map of [
            this.mem.accounts,
            this.mem.rooms,
            this.mem.roomsById,
            this.mem.msgs,
            this.mem.rels,
            this.mem.relsByTarget,
            this.mem.spans,
            this.mem.people
          ])
            map.clear();
        }
      } else {
        this._deleteRows(tx, await this._getAccount(tx, owner));
      }
      if (completion) await completion;
      if (this.legacy && (await this.legacy.probe())) {
        if (!owner) await this.legacy.closeAndDelete();
        else await this.legacy.clearOwner(owner);
      }
      if (this.onStatsDelta) this.onStatsDelta(owner ? { reset: true } : { clearAll: true });
    } catch (error) {
      try {
        tx?.abort();
      } catch {}
      await completion?.catch(() => {});
      throw error;
    }
  }
};
