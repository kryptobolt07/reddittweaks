/* Shared types of the isolated-world chat message cache client. */
import type {
  CoverageInput,
  DimensionRecord,
  HeadInput,
  Identity,
  IdentityInput,
  IngestBatch,
  MessageRecord,
  RawEvent,
  RoomResult,
  SearchParams,
  SpanInput
} from './message-store/types';

export interface CachePort {
  postMessage(message: unknown): void;
  disconnect(): void;
  onMessage: RTBrowserEvent<(packet: RoomPortPacket) => void>;
  onDisconnect: RTBrowserEvent<() => void>;
}
export interface RoomPortPacket {
  records?: MessageRecord[];
  ok?: boolean;
  error?: string;
  result?: RoomResult;
}
export interface CacheProgress {
  loaded: number;
  scanned: number;
}
export interface ImportResult {
  available?: boolean;
  retryable?: boolean;
  held?: boolean;
  cleared?: boolean;
}
export interface PendingBatch extends IngestBatch {
  events: RawEvent[];
  identities: IdentityInput[];
}
export interface PendingItem {
  batch: PendingBatch;
  bytes: number;
  inFlight?: boolean;
}
export interface DimensionPatch {
  owner: string;
  roomId: string;
  eventId: string;
  preview: string;
  width: number;
  height: number;
  revision: number;
  resolve: (value: { changed: boolean }) => void;
}
export interface TaggedError extends Error {
  code?: string;
  account?: string;
  id?: string;
}
export interface CacheStatusEvent {
  owner: string | null;
  statusOnly?: boolean;
  chatSearchEnabled?: boolean;
  contextInvalidated?: boolean;
  error?: string;
  accountChanged?: boolean;
  changed?: boolean;
  cleared?: boolean;
  roomIds?: string[];
  coverageChanged?: boolean;
  savingPending?: boolean;
  importing?: boolean;
  cacheProgress?: CacheProgress | null;
  cacheError?: string;
}
export interface CallParameters extends SearchParams {
  owner?: string;
  roomId?: string;
  roomIds?: string[];
  events?: RawEvent[];
  identities?: IdentityInput[];
  span?: SpanInput | null;
  coverage?: CoverageInput;
  source?: string;
  records?: DimensionRecord[];
  status?: number;
  heads?: HeadInput[];
  op?: string;
  token?: string;
  ids?: Array<[string, string]>;
}
export interface ReadParameters extends CallParameters {
  signal?: AbortSignal;
  retryWrites?: boolean;
  onRecords?: (records: MessageRecord[]) => void;
}
export interface CacheCallReply extends RCSMessagesSearchResult, RCSMessagesSummariesResult {
  redacted?: string[];
  bodies?: { text: string }[];
  ok?: boolean;
  owner?: string;
  error?: string;
  changed?: boolean;
  roomIds?: string[];
  coverageChanged?: boolean;
  selfIdentity?: Identity | null;
  migrating?: boolean;
  records?: MessageRecord[];
  token?: string;
  renewed?: boolean;
  released?: boolean;
  nativeImportComplete?: boolean;
}
export interface IdentityContextResult {
  owner?: string;
  selfIdentity?: IdentityInput | null;
}

export type CacheRuntime = RTExtensionAPI['runtime'] & { connect?(options: { name: string }): CachePort };
export type MemoryStore = InstanceType<typeof RCSMessageStore.Store>;
export interface NativeSelfIdentity {
  id: string;
  name: string;
  self: boolean;
  avatar: string;
}
