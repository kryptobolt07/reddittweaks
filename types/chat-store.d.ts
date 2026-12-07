/* Ambient declarations for the chat store workstream (src/chat/*): globals these modules assign. */

interface RCSOwnershipMember {
  events?: { member?: unknown };
  membership?: unknown;
}
interface RCSOwnershipEvent {
  getSender?(): string | null | undefined;
  event?: { sender?: string };
  sender?: string;
}
interface RCSOwnershipRoom {
  getMember?(owner: string): RCSOwnershipMember | null | undefined;
  getStateEvents?(type: string, key: string): unknown;
  getLiveTimeline?(): { getEvents?(): RCSOwnershipEvent[] } | null | undefined;
}
/** The slice of Reddit's Matrix client the ownership guard reads. */
interface RCSOwnershipClient {
  getUserId?(): string | null | undefined;
  store?: { backend?: { db?: unknown } };
  http?: { opts?: { accessToken?: unknown } };
  on?(event: string, listener: (phase: unknown, before: unknown, data?: { fromCache?: boolean }) => void): unknown;
  getRooms?(): Array<{ roomId?: string } | null | undefined>;
  getRoom?(roomId: string): RCSOwnershipRoom | null | undefined;
}

declare var RCSChatOwnership:
  | Readonly<{
      beforeStart(client?: RCSOwnershipClient | null): Promise<void> | null;
      emptyCache(idb?: IDBFactory): Promise<boolean>;
      track(client?: RCSOwnershipClient | null): void;
      foreign(client?: RCSOwnershipClient | null): boolean;
      owns(client: RCSOwnershipClient, roomId: unknown, events?: RCSOwnershipEvent[]): boolean;
      confirm(client: RCSOwnershipClient, roomId: unknown): boolean;
      held(client: RCSOwnershipClient): string[];
      needsCheck(client: RCSOwnershipClient): boolean;
      checked(client: RCSOwnershipClient): void;
      LAST: string;
      ROOMS: string;
      CLEAR_MS: number;
      RELEASE_MS: number;
    }>
  | undefined;

// Provisional: provided by src/chat/chat-startup.ts
declare var RCSChatStartup:
  | {
      getSettings?(): Promise<{ ok?: boolean; settings?: { chatSearch?: boolean } } | undefined>;
    }
  | undefined;

interface RCSDirectoryAccountStateEntry {
  id: string;
  accountState: RCSAccountState;
  accountStateCheckedAt: number;
}
/** What a directory listener is told: a refreshed list, a restored one, a storage change or a progress label. */
interface RCSDirectoryChange {
  owner?: string;
  records?: RCSDirectoryRenderedRecord[];
  restored?: boolean;
  accountChanged?: boolean;
  fromStorage?: boolean;
  reconcile?: boolean;
  accountStates?: RCSDirectoryAccountStateEntry[];
  label?: string;
  loaded?: number;
  revision?: string;
  metadataVersion?: string | number;
  directoryCursor?: string | null;
  discoveryComplete?: boolean;
  activityCursor?: string | null;
  activityComplete?: boolean;
}
interface RCSDirectoryEntryShape {
  records: RCSDirectoryRenderedRecord[];
  identities?: Record<string, RCSDirectoryIdentity>;
  directoryComplete?: boolean;
  activityComplete?: boolean;
  directoryCursor?: string | null;
  activityCursor?: string | null;
  directoryVerifiedAt?: number;
  nativeRevision?: string;
  revision?: string;
}
interface RCSDirectoryLoad {
  promise: Promise<RCSDirectoryRenderedRecord[]>;
  cancel(): void;
}
declare var RCSDirectory:
  | Readonly<{
      load(force?: boolean, onProgress?: (value: RCSDirectoryChange) => void): RCSDirectoryLoad;
      classify(source: string, ids: unknown): void;
      setEnabled(next?: unknown): void;
      isEnabled(): boolean;
      getOwner(): string;
      getStartup(): { pending: boolean; owner: string; entry: RCSDirectoryEntryShape | null };
      onChange(listener: (value: RCSDirectoryChange) => void): () => boolean;
    }>
  | undefined;

interface Window {
  credentialless?: boolean;
}

interface RCSMessageStoreOptions {
  indexedDB?: IDBFactory | null;
  name?: string;
  legacyName?: string | null;
  legacy?: RCSLegacyV1BridgeInstance | null;
  onStatsDelta?: ((delta: import('../src/chat/message-store/types').StatsDelta) => void) | null;
  owner?: string;
  migrateLegacy?: boolean;
  trackChanges?: boolean;
  keepProjection?: (owner: string) => boolean;
  projectionBudget?: number;
}

interface RCSLegacyV1BridgeInstance {
  idb: IDBFactory | null;
  name: string | null;
  dbPromise: Promise<IDBDatabase> | null;
  probe(): Promise<boolean>;
  owners(): Promise<string[]>;
  hasOwner(owner: string): Promise<boolean>;
  clearOwner(owner?: string): Promise<void>;
  closeAndDelete(): Promise<void>;
}

interface RCSMessageStoreInstance {
  owner: string;
  closed: boolean;
  projections: Map<string, unknown>;
  close(): Promise<void>;
  transaction(
    names: import('../src/chat/message-store/types').StoreName | import('../src/chat/message-store/types').StoreName[],
    mode?: IDBTransactionMode
  ): Promise<IDBTransaction | null | undefined>;
  _readAccountQuick(owner: string): Promise<import('../src/chat/message-store/types').AccountRow | undefined>;
  _deleteRows(tx: IDBTransaction | null | undefined, acc: import('../src/chat/message-store/types').AccountRow | undefined): void;
  dropProjection(owner: string | null): void;
  accountsList(): Promise<import('../src/chat/message-store/types').AccountRow[]>;
  person(owner: string): Promise<{ name: string; avatar: string }>;
  clear(owner?: string): Promise<void>;
  ensureMigration(
    owner?: string,
    options?: {
      batchEvents?: number;
      onBatch?: (batch: import('../src/chat/message-store/types').MigrationBatch) => void;
    }
  ): Promise<import('../src/chat/message-store/types').MigrationResult>;
  ingest(batch: import('../src/chat/message-store/types').IngestBatch): Promise<{
    owner: string;
    persistent: boolean;
    changed: boolean;
    roomIds?: string[];
    coverageChanged?: boolean;
  }>;
  rememberDimensions(
    batch: import('../src/chat/message-store/types').DimensionBatch
  ): Promise<{ owner?: string; changed: boolean; roomIds: string[] }>;
  markInaccessible(
    owner: string,
    roomId: string,
    status?: number
  ): Promise<{ owner: string; roomId: string; inaccessible: { status: number; at: number } | null }>;
  updateHeads(
    owner: string,
    heads: import('../src/chat/message-store/types').HeadInput[]
  ): Promise<{ owner: string; updated: number }>;
  importState(owner: string, mark?: boolean): Promise<boolean>;
  coverage(
    owner: string,
    roomIds?: string[]
  ): Promise<{ owner: string; rooms: Record<string, import('../src/chat/message-store/types').RoomCoverageReport> }>;
  search(
    owner: string,
    params?: import('../src/chat/message-store/types').SearchParams,
    directory?: import('../src/chat/message-store/types').DirectoryLike
  ): Promise<import('../src/chat/message-store/types').SearchResult>;
  searchCount(
    owner: string,
    params?: import('../src/chat/message-store/types').SearchParams,
    directory?: import('../src/chat/message-store/types').DirectoryLike
  ): Promise<import('../src/chat/message-store/types').CountResult>;
  messageBodies(
    owner: string,
    ids: Array<[string, string]>
  ): Promise<{ owner: string; bodies: Array<{ roomId: string; id: string; text: string }> }>;
  room(
    owner: string,
    roomId: string,
    directory?: import('../src/chat/message-store/types').DirectoryLike,
    options?: {
      committed?: boolean;
      send?: (records: import('../src/chat/message-store/types').MessageRecord[]) => void;
    }
  ): Promise<import('../src/chat/message-store/types').RoomResult>;
  summaries(
    owner: string,
    options?: { committed?: boolean }
  ): Promise<import('../src/chat/message-store/types').SummariesResult>;
  stats(
    owner?: string,
    options?: { committed?: boolean; includeOwners?: boolean }
  ): Promise<import('../src/chat/message-store/types').StatsReport>;
}

declare var RCSMessageStore: Readonly<{
  Store: new (options?: RCSMessageStoreOptions) => RCSMessageStoreInstance;
  LegacyV1Bridge: new (idb: IDBFactory | null, name: string | null) => RCSLegacyV1BridgeInstance;
  compact(
    raw: import('../src/chat/message-store/types').RawEvent | null | undefined,
    roomId?: string
  ): import('../src/chat/message-store/types').CompactEvent | null;
  reduce(
    row: import('../src/chat/message-store/types').V1Row,
    events: import('../src/chat/message-store/types').CompactEvent[],
    coverage?: import('../src/chat/message-store/types').CoverageInput | import('../src/chat/message-store/types').V1Coverage
  ): import('../src/chat/message-store/types').V1Row;
  ownerOK(value: unknown): value is string;
  previewURL(value: unknown): string;
  parseSeq(seqId: unknown): { p: string; s: number } | null;
  isUnknownEvent(raw?: import('../src/chat/message-store/types').RawEvent | null): boolean;
  mergeSpanList(
    existing: import('../src/chat/message-store/types').SpanRow[],
    incoming: Partial<import('../src/chat/message-store/types').SpanRow> & {
      a: number;
      n: number;
      lo: number;
      hi: number;
    }
  ): {
    merged: import('../src/chat/message-store/types').SpanRow;
    removed: import('../src/chat/message-store/types').SpanRow[];
    all: import('../src/chat/message-store/types').SpanRow[];
  };
  MEDIA_BITS: Record<import('../src/chat/message-store/types').MediaType, number>;
}>;

declare var RCSMessageAccounts:
  | Readonly<{
      Accounts: unknown;
    }>
  | undefined;

declare var RCSMessages:
  | Readonly<Record<string, unknown>>
  | undefined;
