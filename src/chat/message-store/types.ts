/* Row, record and query shapes of the saved-message store (src/chat/message-store.ts). Types only: this file emits no code. */

export type MediaType = 'image' | 'gif' | 'video' | 'audio' | 'file' | 'link';
export type MediaCounts = Record<MediaType, number>;
export type SearchFrom = 'all' | 'me' | 'them';
export type SearchSort = 'newest' | 'oldest' | 'relevant';

// --- Events as Reddit's chat client hands them over ---
export interface RawInfo {
  mimetype?: unknown;
  w?: number;
  h?: number;
  width?: number;
  height?: number;
  thumbnail_url?: unknown;
  thumbnail_info?: RawInfo;
}
export interface RawContent {
  body?: unknown;
  formatted_body?: unknown;
  msgtype?: string;
  info?: RawInfo;
  url?: unknown;
  rcs_preview_url?: unknown;
  redacts?: unknown;
  'm.relates_to'?: { rel_type?: string; event_id?: unknown };
  'm.new_content'?: RawContent;
}
export interface RawEvent {
  event_id?: unknown;
  room_id?: unknown;
  type?: string;
  sender?: unknown;
  origin_server_ts?: number;
  state_key?: unknown;
  seq_id?: unknown;
  redacts?: unknown;
  content?: RawContent;
  unsigned?: {
    redacted_because?: unknown;
    'm.relations'?: { 'm.thread'?: { count?: number; latest_event?: { origin_server_ts?: number } } };
  };
}

/** One event reduced to the fields the store keeps. */
export interface CompactEvent {
  id: string;
  room: string;
  type: string;
  sender: string;
  time: number;
  body: string;
  attachmentType: string;
  attachmentMime: string;
  attachmentPreview?: string;
  attachmentWidth?: number;
  attachmentHeight?: number;
  attachmentDimensionsSource?: string;
  replaces: string;
  thread: boolean;
  threadRoot: string;
  redacts: string;
  redacted: boolean;
  seq?: number;
  seqScope?: string;
  seqRaw?: string;
  threadCount?: number;
  threadLatestTs?: number;
}

export interface SpanInput {
  lo: number;
  hi: number;
  p?: string;
  tLo?: number;
  tHi?: number;
  bottom?: boolean;
  src?: string;
  unknownDelta?: number;
  overlapLegacy?: boolean;
}
export interface CoverageInput {
  complete?: boolean;
  dateComplete?: boolean;
  dates?: { from?: unknown; to?: unknown };
}
export interface IdentityInput {
  id?: unknown;
  name?: unknown;
  avatar?: unknown;
  aliases?: unknown;
  self?: unknown;
  historical?: unknown;
  historicalName?: unknown;
  unavailable?: unknown;
  accountUnavailable?: unknown;
  availabilityKnown?: unknown;
}
/** What a save carries: events, the people they name and, for a history page, the span it covered. */
export interface IngestBatch {
  owner: string;
  roomId?: string;
  events?: RawEvent[];
  identities?: IdentityInput[];
  span?: SpanInput | null;
  coverage?: CoverageInput;
  source?: string;
  _internalMigration?: boolean;
}
export interface DimensionRecord {
  roomId: string;
  eventId: string;
  preview: string;
  width: number;
  height: number;
}
export interface DimensionBatch {
  owner: string;
  records: DimensionRecord[];
}
export interface HeadInput {
  roomId?: unknown;
  lastSeq?: unknown;
}

// --- Rows ---
export interface Identity {
  id: string;
  name: string;
  avatar: string;
  self: boolean;
  historical: boolean;
  unavailable: boolean;
  availabilityKnown: boolean;
  aliases?: string[];
}
export interface MsgBase {
  b?: string;
  f?: number;
  m?: string;
  v?: string;
  w?: number;
  h?: number;
  ds?: string;
}
export interface MsgRow extends MsgBase {
  a: number;
  n: number;
  e: string;
  p: string;
  s?: number;
  t: number;
  u: string;
  th?: string;
  eb?: string;
  et?: number;
  orig?: MsgBase;
  approxBytes?: number;
}
export interface RelRow extends MsgBase {
  a: number;
  n: number;
  e: string;
  k: 'edit' | 'redact';
  target: string;
  t: number;
  u: string;
  x?: 1;
  approxBytes?: number;
}
export interface LatestRow {
  e: string;
  t: number;
  s?: number;
  u: string;
  b: string;
  f: number;
  m?: string;
  v?: string;
  w?: number;
  h?: number;
}
export interface ThreadInfo {
  root: string;
  count: number;
  dirty: boolean;
  latestTs?: number;
  rootTs?: number;
}
export interface RoomCoverage {
  complete: boolean;
  dateComplete: boolean;
  dates?: { from: string; to: string };
}
export interface RoomRow {
  a: number;
  n: number;
  roomId: string;
  latest: LatestRow | null;
  headSeen: { s: number; at: number } | null;
  threads: Record<string, ThreadInfo>;
  inaccessible: { status: number; at: number } | null;
  legacyComplete: { at: number } | null;
  coverage: RoomCoverage;
  msgCount: number;
  unknownCount: number;
  hasRels?: boolean;
  approxBytes?: number;
}
export interface SpanRow {
  a: number;
  n: number;
  p: string;
  lo: number;
  hi: number;
  tLo: number;
  tHi: number;
  bottom: boolean;
  at: number;
  src: string;
}
export interface PersonRow extends Identity {
  a: number;
  approxBytes?: number;
}
export interface AccountStats {
  messages: number;
  rooms: number;
  completeRooms: number;
  bytes: number;
  unknownEvents?: number;
}
export interface Migration {
  state: string;
  cursor: string;
  error?: string;
}
export interface AccountRow {
  owner: string;
  a: number;
  nextRoom: number;
  nativeImportComplete: boolean;
  nativeReconciledAt: number;
  migration: Migration;
  stats: AccountStats;
  mediaTypeCounts: MediaCounts;
  unknownEvents?: number;
}
export interface MetaRow {
  key: string;
  value?: number;
  a?: number;
  n?: number;
  stamp?: string;
  gone?: boolean;
  table?: string;
  after?: unknown[];
}
export type StoreName = 'accounts' | 'rooms' | 'msgs' | 'rels' | 'spans' | 'people' | 'meta';

/** The in-memory mirror a store without IndexedDB keeps. */
export interface MemoryMirror {
  accounts: Map<string, AccountRow>;
  rooms: Map<string, RoomRow>;
  roomsById: Map<string, number>;
  msgs: Map<string, MsgRow>;
  rels: Map<string, RelRow>;
  relsByTarget: Map<string, Set<string>>;
  spans: Map<string, SpanRow>;
  people: Map<string, PersonRow>;
  meta: Map<string, MetaRow>;
}

// --- Version 1 rows (rcs-messages-v1) ---
export interface V1Record {
  id: string;
  bodyEvent: string;
  sender: string;
  time: number;
  thread: boolean;
  threadRoot: string;
}
export interface V1Coverage {
  complete: boolean;
  dateComplete: boolean;
  dates?: { from: string; to: string };
}
export interface V1Row {
  owner: string;
  roomId: string;
  events: CompactEvent[];
  records: V1Record[];
  coverage?: V1Coverage;
  approxBytes?: number;
}
export interface V1Identities {
  owner: string;
  people: Record<string, Identity>;
  approxBytes?: number;
  nativeImportComplete?: boolean;
  nativeReconciledAt?: number;
}

// --- Queries and answers ---
export interface QueryDates {
  from?: string;
  to?: string;
}
export interface DirectoryLike {
  identities?: Record<string, IdentityInput | undefined>;
}
export interface SearchParams {
  query?: string;
  roomId?: string;
  roomIds?: string[];
  dates?: QueryDates;
  from?: SearchFrom;
  wholeWord?: boolean;
  sort?: SearchSort;
  grouped?: boolean;
  limit?: number;
  offset?: number;
  committed?: boolean;
  minTimeExclusive?: number;
  stopAt?: number;
}
export interface StoredSearchParams extends SearchParams {
  countOnly?: boolean;
}
export interface MessageRecord {
  id: string;
  roomId: string;
  text: string;
  sender: string;
  timestamp: string | number;
  attachmentType: string;
  attachmentMime: string;
  attachmentPreview: string;
  attachmentWidth?: number;
  attachmentHeight?: number;
  author: string;
  authorSelf: boolean;
  authorHistorical: boolean;
  authorUnavailable: boolean;
  avatar: string;
  thread: boolean;
  threadRoot: string;
  authorAliases?: string[];
}
export interface SearchStats {
  messages: number;
  rooms: number;
  completeRooms: number;
  approxBytes: number;
  unknownEvents?: number;
}
export interface SearchCoverage {
  complete: boolean;
  dateComplete?: boolean;
  unknownRooms?: boolean;
  threadsVerified?: boolean;
  dates?: { from: string; to: string };
}
export interface SearchGroup {
  roomId: string;
  total: number;
  records: MessageRecord[];
}
export interface SearchMeta {
  owner: string;
  selfIdentity: Identity | null;
  persistent: boolean;
  migrating?: boolean;
  total: number;
  hasMore: boolean;
  matchedRooms: number;
  mediaCounts: MediaCounts;
  availableMediaTypes: string[];
  stats: SearchStats;
  coverage: SearchCoverage;
}
export interface SearchResult extends SearchMeta {
  records: MessageRecord[];
  groups?: SearchGroup[];
}
export interface RoomResult extends SearchMeta {
  records?: MessageRecord[];
}
export interface CountResult {
  certified: number;
}
export interface SummaryRecord {
  id: string;
  roomId: string;
  attachmentType: string;
  attachmentMime: string;
  attachmentPreview: string;
  attachmentWidth?: number;
  attachmentHeight?: number;
  text: string;
  timestamp: string;
  seq?: number;
  authorSelf: boolean;
  author: string;
}
export interface SummariesResult {
  owner: string;
  selfIdentity: Identity | null;
  persistent: boolean;
  summaries: SummaryRecord[];
}
export interface StatsDelta {
  owner?: string;
  messages?: number;
  rooms?: number;
  completeRooms?: number;
  approxBytes?: number;
  removed?: boolean;
  reset?: boolean;
  clearAll?: boolean;
}
export interface CoverageSpan {
  lo: number;
  hi: number;
  tLo: number;
  tHi: number;
  bottom: boolean;
  at: number;
  src: string;
}
export interface RoomCoverageReport {
  spans: Record<string, CoverageSpan[]>;
  headSeen: { s: number; at: number } | null;
  threads: Record<string, ThreadInfo>;
  inaccessible: { status: number; at: number } | null;
  legacyComplete: { at: number } | null;
  unknownCount: number;
  coverage: RoomCoverage;
  latest: LatestRow | null;
  msgCount: number;
}
export interface StatsReport {
  owner?: string;
  persistent: boolean;
  nativeImportComplete?: boolean;
  nativeReconciledAt?: number;
  accounts?: number;
  owners?: string[];
  stats: SearchStats;
}
export interface MigrationResult {
  migrated: boolean;
  deletedV1?: boolean;
  error?: string;
}
export interface MigrationBatch {
  owner: string;
  roomId: string;
  offset: number;
  count: number;
}
