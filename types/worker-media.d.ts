/* Ambient declarations for the worker-media workstream: the download model, the Visual Search model and broker,
   and the TC39 base64 helpers that the broker feature-detects. */

// Newer engines (Chrome 141+, Firefox 133+) add these to Uint8Array; the code feature-detects them.
interface Uint8Array {
  toBase64?(): string;
}
interface Uint8ArrayConstructor {
  fromBase64?(value: string): Uint8Array<ArrayBuffer>;
}

declare var RTDownloadModel: Readonly<import('../src/media/download-model-types').DownloadModelApi> | undefined;
declare var RTVisualSearchModel:
  | Readonly<import('../src/visual-search/model-types').VisualSearchModel>
  | undefined;
declare var RTVisualSearchBroker: Readonly<import('../src/visual-search/model-types').VisualSearchBroker> | undefined;

// Provisional: provided by extension/message-store.js and extension/message-accounts.js (the chat-store workstream
// converts them and replaces these declarations).
interface RCSMessageReply {
  [key: string]: unknown;
}
interface RCSMessageAccountStats {
  owner: string;
  name: string;
  stats: { messages: number; rooms: number; completeRooms: number; approxBytes: number };
}
interface RCSMessageAccountsHost {
  readonly persistent: boolean;
  writeEpoch: number;
  readonly locks: { has(owner: string): boolean };
  resume(options?: { recheck?: boolean }): Promise<unknown>;
  clear(owner?: string): Promise<unknown>;
  accounts(): Promise<RCSMessageAccountStats[]>;
  ingest(batch: object): Promise<RCSMessageReply & { changed?: boolean; coverageChanged?: boolean; roomIds?: string[] }>;
  rememberDimensions(batch: object): Promise<RCSMessageReply & { changed?: boolean; roomIds?: string[] }>;
  markInaccessible(owner: string, roomId: unknown, status: unknown): Promise<RCSMessageReply>;
  updateHeads(owner: string, heads: unknown): Promise<RCSMessageReply>;
  importState(owner: string, mark?: boolean): Promise<unknown>;
  coverage(owner: string, roomIds: unknown): Promise<RCSMessageReply>;
  search(owner: string, params: object, directory: RCSDirectoryView | undefined): Promise<RCSMessageReply>;
  searchCount(owner: string, params: object, directory: RCSDirectoryView | undefined): Promise<RCSMessageReply>;
  messageBodies(owner: string, ids: unknown): Promise<RCSMessageReply>;
  room(
    owner: string,
    roomId: string,
    directory: RCSDirectoryView | undefined,
    options: { committed: boolean; send?: (records: unknown) => void }
  ): Promise<RCSMessageReply>;
  summaries(owner: string, options: { committed: boolean }): Promise<RCSMessageReply>;
  stats(owner: string, options: { committed: boolean }): Promise<RCSMessageReply>;
}
declare var RCSMessageStore: Readonly<{ ownerOK(owner: unknown): owner is string }>;
declare var RCSMessageAccounts: Readonly<{
  Accounts: new (options: {
    onStatsDelta?: ((delta: import('../src/worker/cache-broker-types').MessageStatsDelta) => void) | null;
    onWorking?: (() => void) | null;
    copyDelay?: number;
  }) => RCSMessageAccountsHost;
}>;

// Test hooks that the embed player reads; the unit tests set them on the frame's global.
declare var __rtEmbedHold2xTest: boolean | undefined;
declare var __rtEmbedPreviewTest: boolean | undefined;
