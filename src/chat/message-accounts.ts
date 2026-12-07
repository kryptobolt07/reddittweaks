/* One message database per Reddit account (docs/chat-history-search-spec.md). The registry lists them and holds the only
   switch that decides where an account lives: 'copying' (still the shared database), 'ready' (its own), 'deleting'. */
import { installMethods } from '../core/install-methods';
import type {
  DimensionBatch,
  DirectoryLike,
  HeadInput,
  IngestBatch,
  MessageRecord,
  SearchParams,
  StatsDelta
} from './message-store/types';
import { accountsEnv } from './message-accounts/shared';
import type { CopyTask, RegistryEntry, RegistryMeta, SharedReads } from './message-accounts/shared';
import { registryMethods } from './message-accounts/registry';
import { migrationMethods } from './message-accounts/migration';
import { deleteMethods } from './message-accounts/delete';

interface AccountsOptions {
  indexedDB?: IDBFactory | null;
  registryName?: string;
  prefix?: string;
  sharedName?: string;
  legacyName?: string | null;
  onStatsDelta?: ((delta: StatsDelta) => void) | null;
  onWorking?: ((info: { owner: string }) => void) | null;
  copyDelay?: number;
  batchRows?: number;
}

export class Accounts {
  declare idb: IDBFactory | null;
  declare persistent: boolean;
  declare registryName: string;
  declare prefix: string;
  declare sharedName: string;
  declare onStatsDelta: ((delta: StatsDelta) => void) | null;
  declare onWorking: ((info: { owner: string }) => void) | null;
  declare copyDelay: number;
  declare batchRows: number;
  declare legacy: RCSLegacyV1BridgeInstance | null;
  declare writeEpoch: number;
  declare searchOwner: string | undefined;
  declare keepProjection: (owner: string) => boolean;
  declare routes: Map<string, Promise<RCSMessageStoreInstance>>;
  declare stores: Map<string, RCSMessageStoreInstance>;
  declare locks: Map<string, Promise<unknown>>;
  declare copies: Map<string, CopyTask>;
  declare copyQueue: Promise<void>;
  declare sharedReads: Map<string, SharedReads>;
  declare shared: RCSMessageStoreInstance | null;
  declare sharedOpening: Promise<RCSMessageStoreInstance | null> | null;
  declare barrier: Promise<void>;
  declare resuming: Promise<void> | null;
  declare dropping: Promise<void>;
  declare cleared: number;
  declare registry: Promise<IDBDatabase> | null | undefined;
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
  }: AccountsOptions = {}) {
    this.idb = indexedDB;
    this.persistent = Boolean(indexedDB);
    this.registryName = registryName;
    this.prefix = prefix;
    this.sharedName = sharedName;
    this.onStatsDelta = onStatsDelta;
    this.onWorking = onWorking;
    this.copyDelay = copyDelay;
    this.batchRows = batchRows;
    this.legacy =
      this.persistent && legacyName ? new accountsEnv.LegacyV1Bridge(indexedDB, legacyName) : null;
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
  databaseName(owner: string) {
    return this.prefix + owner;
  }

  // --- Same calls as one Store, for the account named in each ---
  ingest(batch: IngestBatch) {
    return this._write(batch?.owner, (store) => store.ingest(batch));
  }
  rememberDimensions(batch: DimensionBatch) {
    return this._write(batch?.owner, (store) => store.rememberDimensions(batch));
  }
  markInaccessible(owner: string, roomId: string, status?: number) {
    return this._write(owner, (store) => store.markInaccessible(owner, roomId, status));
  }
  updateHeads(owner: string, heads: HeadInput[]) {
    return this._write(owner, (store) => store.updateHeads(owner, heads));
  }
  importState(owner: string, mark = false) {
    return mark
      ? this._write(owner, (store) => store.importState(owner, true))
      : this._read(owner, (store) => store.importState(owner));
  }
  coverage(owner: string, roomIds?: string[]) {
    return this._read(owner, (store) => store.coverage(owner, roomIds));
  }
  rememberSearchOwner(owner: string) {
    const previous = this.searchOwner;
    if (previous === owner || !accountsEnv.ownerOK(owner)) return;
    this.searchOwner = owner;
    // In-flight readers can finish with their snapshots. A late cold build
    // checks keepProjection before retaining itself.
    this.stores.get(previous!)?.projections.delete(previous!);
    this.shared?.projections.delete(previous!);
  }
  search(owner: string, params?: SearchParams, directory?: DirectoryLike) {
    this.rememberSearchOwner(owner);
    return this._read(owner, (store) => store.search(owner, params, directory));
  }
  searchCount(owner: string, params?: SearchParams, directory?: DirectoryLike) {
    this.rememberSearchOwner(owner);
    return this._read(owner, (store) => store.searchCount(owner, params, directory));
  }
  messageBodies(owner: string, ids: Array<[string, string]>) {
    return this._read(owner, (store) => store.messageBodies(owner, ids));
  }
  room(
    owner: string,
    roomId: string,
    directory?: DirectoryLike,
    options?: { committed?: boolean; send?: (records: MessageRecord[]) => void }
  ) {
    return this._read(owner, (store) => store.room(owner, roomId, directory, options));
  }
  summaries(owner: string, options?: { committed?: boolean }) {
    return this._read(owner, (store) => store.summaries(owner, options));
  }
  stats(owner: string, options: { committed?: boolean; includeOwners?: boolean } = { committed: true }) {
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

type RegistryMethods = typeof registryMethods;
type MigrationMethods = typeof migrationMethods;
type DeleteMethods = typeof deleteMethods;
export interface Accounts extends RegistryMethods, MigrationMethods, DeleteMethods {
  _registryGet(table: 'accounts', key: string): Promise<RegistryEntry | undefined>;
  _registryGet(table: 'meta', key: string): Promise<RegistryMeta | undefined>;
}

(() => {
  const { Store, LegacyV1Bridge, ownerOK } = RCSMessageStore;
  accountsEnv.Store = Store;
  accountsEnv.LegacyV1Bridge = LegacyV1Bridge;
  accountsEnv.ownerOK = ownerOK;
  installMethods(Accounts, registryMethods, migrationMethods, deleteMethods);
  globalThis.RCSMessageAccounts = Object.freeze({ Accounts });
})();
