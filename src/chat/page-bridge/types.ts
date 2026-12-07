/* Shapes shared by the page-world chat bridge (src/chat/page-bridge.ts). */

export interface HeaderMap {
  get?(name: string): string | null | undefined;
  'retry-after'?: string;
  'Retry-After'?: string;
}

export interface BridgeProblemError extends Error {
  rcsMessage?: string;
  httpStatus?: number;
  status?: number;
  errcode?: string;
  response?: { status?: number; headers?: HeaderMap };
  headers?: HeaderMap;
  httpHeaders?: HeaderMap;
  data?: { retry_after_ms?: number };
  retry_after_ms?: number;
}

export interface MediaInfo {
  mimetype?: string;
  w?: number;
  h?: number;
  width?: number;
  height?: number;
  thumbnail_url?: string;
  thumbnail_info?: MediaInfo;
}

export interface MatrixEventContent {
  body?: string;
  msgtype?: string;
  url?: string;
  info?: MediaInfo;
  rcs_preview_url?: string;
  redacts?: string;
  displayname?: string;
  avatar_url?: string;
  membership?: string;
  name?: string;
  type?: string;
  participants?: string[];
  'm.relates_to'?: { rel_type?: string; event_id?: string };
  'm.new_content'?: MatrixEventContent;
  [key: string]: unknown;
}

export interface MatrixUnsigned {
  redacted_because?: { event_id?: string };
  'm.relations'?: {
    'm.thread'?: {
      count?: number;
      latest_event?: { origin_server_ts?: number };
    };
    'com.reddit.profile'?: {
      username?: string;
      icon_url?: string;
    };
  };
}

export interface MatrixRawEvent {
  event_id: string;
  room_id?: string;
  type: string;
  sender: string;
  state_key?: string;
  origin_server_ts?: number;
  seq_id?: number | string;
  redacts?: string;
  content?: MatrixEventContent;
  unsigned?: MatrixUnsigned;
}

export interface MatrixEventWrapper {
  event?: MatrixRawEvent;
  roomId?: string;
  room_id?: string;
  getId?(): string;
  getSender?(): string;
  getRoomId?(): string;
  getTs?(): number;
  getContent?(): MatrixEventContent;
  getUnsigned?(): MatrixUnsigned;
}

export type MatrixEventLike = MatrixRawEvent | MatrixEventWrapper;

export interface MatrixThread {
  roomId?: string;
  rootEvent?: MatrixEventLike;
  events?: MatrixEventLike[];
  getEvents?(): MatrixEventLike[];
}

export interface MatrixMember {
  userId: string;
  membership: string;
  rawDisplayName?: string;
  name?: string;
  getMxcAvatarUrl?(): string;
  events?: { member?: MatrixEventWrapper };
}

export interface MatrixRoom {
  roomId: string;
  name?: string;
  summaryHeroes?: string[];
  getMyMembership?(): string;
  getMembers?(): MatrixMember[];
  getUnreadNotificationCount?(kind: string): number;
  getStateEvents?(type: string, stateKey: string): MatrixEventWrapper | null | undefined;
  currentState?: {
    getStateEvents?(type: string, stateKey: string): MatrixEventWrapper | null | undefined;
  };
  getAccountData?(type: string): { getContent?(): { hidden?: boolean } } | null | undefined;
  getLastActiveTimestamp?(): number;
  getLiveTimeline?(): { getEvents?(): MatrixEventLike[] } | null | undefined;
  getUnfilteredTimelineSet?():
    | {
        getEvents?(): MatrixEventLike[];
        findEventById?(id: string): unknown;
      }
    | null
    | undefined;
  getThreads?(): MatrixThread[];
  findEventById?(id: string): unknown;
}

export interface RoomListResponse {
  rooms?: RawRoom[];
  next_batch?: string | null;
}

export interface MatrixUser {
  rawDisplayName?: string;
  displayName?: string;
  avatarUrl?: string;
}

export interface MatrixClient {
  getUserId(): string;
  getUser?(id: string): MatrixUser | null | undefined;
  getRooms?(): MatrixRoom[];
  getRoom?(roomId: string): MatrixRoom | null | undefined;
  getAccountData?(type: string): { getContent(): Record<string, unknown> } | null | undefined;
  mxcUrlToHttp?(mxc: string, width?: number, height?: number, method?: string): string | null | undefined;
  isInitialSyncComplete?(): boolean;
  syncApi?: { savedSyncPromise?: Promise<unknown> };
  store?: { backend?: { db?: IDBDatabase } };
  http: {
    opts?: { accessToken?: unknown };
    authedRequest<T = Record<string, unknown>>(
      method: string,
      path: string,
      params?: Record<string, unknown>
    ): Promise<T>;
  };
  getRoomList?(options: Record<string, unknown>): Promise<RoomListResponse>;
  storeInactiveRoom?(raw: RawRoom): void;
  fetchRoomEvent?(roomId: string, eventId: string): Promise<unknown>;
  on?(type: 'sync', handler: (phase: unknown, before: unknown, data?: { fromCache?: boolean }) => void): void;
  on?(type: string, handler: (...args: unknown[]) => void): void;
  off?(type: string, handler: (...args: unknown[]) => void): void;
  removeListener?(type: string, handler: (...args: unknown[]) => void): void;
}

export interface RedditUserProfile {
  isDeleted?: boolean;
  name?: string;
  displayName?: string;
  prefixedName?: string;
  avatar?: { src?: string };
  snoovatarIcon?: { src?: string };
}

export interface UsersController {
  getRedditUserById?(id: string): Promise<RedditUserProfile | null | undefined>;
}

export interface RsHistoryHost extends HTMLElement {
  navigate?(route: string): Promise<unknown> | void;
}

export interface RsHostElement extends HTMLElement {
  client?: MatrixClient;
  users?: UsersController;
  usersController?: UsersController;
  roomController?: { users?: UsersController; roomId?: string };
  event?: MatrixEventLike;
  room?: { roomId?: string };
  roomId?: string;
  updated?: (...args: unknown[]) => unknown;
  requestUpdate?: () => void;
}

export interface RawBridgeContext {
  client?: MatrixClient;
  matrix?: RsHostElement | null;
  users?: UsersController;
  history?: RsHistoryHost | null;
  all?: (selector: string) => Element[];
  rsHosts?: RsHostElement[];
}

export interface BridgeContext extends RawBridgeContext {
  client: MatrixClient;
}

export interface WatchBinding {
  client: MatrixClient;
  owner: string;
}

export interface SpanMeta {
  p?: string;
  lo: number;
  hi: number;
  tLo: number;
  tHi: number;
  bottom: boolean;
  src?: string;
  overlapLegacy?: boolean;
  unknownDelta?: number;
}

export interface PersistedThreadInfo {
  root: string;
  count: number;
  dirty?: boolean;
  latestTs?: number;
  rootTs?: number;
}

export interface PersistedRoomCoverage {
  spans?: Record<string, SpanMeta[]>;
  threads?: Record<string, PersistedThreadInfo>;
  headSeen?: { s?: number };
  latest?: { t?: number; e?: string };
  inaccessible?: boolean;
  unknownCount?: number;
  legacyComplete?: boolean;
}

export interface HistoryRoomState extends RCSHistoryRoom {
  hydratedFromStore?: boolean;
  persistedCoverage?: PersistedRoomCoverage | null;
  resumedFromStore?: boolean;
  loading: {
    jobs: Set<BridgeJob>;
    promise: Promise<RCSHistoryMessage[]> | null;
  } | null;
}

export interface DateRangeInput {
  from?: string;
  to?: string;
}

export interface QueryCriteria {
  query: string;
  from: string;
  wholeWord: boolean;
  dates: { from: string; to: string };
  roomIds?: string[];
}

export interface BackfillPlan {
  roomIds: string[] | null;
  excludeRoomIds: string[] | null;
  start: number;
  end: number;
  maxRequests: number;
  maxMs: number;
  refreshHeads: boolean;
  targetMatches: number;
  queryCriteria: QueryCriteria | null;
}

export interface BridgeRequest {
  channel?: string;
  id?: string;
  method?: string;
  owner?: string;
  roomId?: string;
  roomIds?: string[];
  knownIds?: string[];
  changedIds?: string[];
  profileChangedIds?: string[];
  eventId?: string;
  thread?: boolean;
  dates?: DateRangeInput;
  refresh?: boolean;
  refreshProfiles?: boolean;
  restart?: boolean;
  awaitCache?: boolean;
  activityCursor?: string;
  directoryCursor?: string;
  ackMetadataVersion?: number;
  records?: ConversationRecord[];
  identities?: BridgeIdentityInput[];
  people?: unknown[];
  rooms?: unknown[];
  restoring?: boolean;
  ids?: string[];
  source?: string;
  plan?: Partial<BackfillPlan> & { queryCriteria?: Partial<QueryCriteria> | null };
  broadcast?: (fields: Record<string, unknown>) => void;
  [key: string]: unknown;
}

export interface BridgeJob {
  cancelled?: boolean;
  stage?: string;
  request?: BridgeRequest;
  priority: 'interactive' | 'background';
  binding?: WatchBinding | null;
  owner?: string;
  loaded?: number;
  optional?: boolean;
  timeoutMs?: number;
  requestedDates?: DateRangeInput;
  historyMeta?: Record<string, unknown>;
  leaseToken?: string;
  plan?: BackfillPlan;
  retargeted?: boolean;
  dateStart?: () => number;
}

export interface NativeCaptureJob {
  native?: MatrixRoom;
  history?: HistoryRoomState;
  roomId?: string;
  force?: boolean;
  wanted?: Set<string>;
  identities?: string[];
}

export type WeakOrDirectEventRef = WeakRef<MatrixRawEvent> | MatrixRawEvent;

export interface NativeCaptureState {
  client: MatrixClient;
  owner: string;
  pending: Map<string, NativeCaptureJob>;
  snapshots: Map<string, WeakOrDirectEventRef[]>;
  task: Promise<void> | null;
  recovery: string | null;
  incomplete: boolean;
  missing: Set<string>;
  failed?: boolean;
  importHeld?: boolean;
  announced?: boolean;
  localSource?: IDBDatabase | null;
  attachment?: string;
  askAfter?: number;
}

export interface IdentityEntry {
  name: string;
  avatar?: string;
  aliases: string[];
  time: number;
  recoveryCheckedAt?: number;
  recoveryStatus?: string;
}

export interface ProfileEntry {
  name: string;
  avatar: string;
  aliases: string[];
  deleted: boolean;
  availabilityKnown: boolean;
  verifiedAt: number;
  provenance: string;
  pending: boolean;
  retryAfter: number;
  accountState?: string;
  accountStateCheckedAt?: number;
}

export interface RenderedIdentity {
  name: string;
  avatar: string;
}

export interface BridgeIdentityInput {
  id: string;
  name?: string;
  avatar?: string;
  aliases?: string[];
  accountUnavailable?: boolean;
  availabilityKnown?: boolean;
  verifiedAt?: number;
  observedAt?: number;
  provenance?: string;
  pending?: boolean;
  profileRetryAt?: number;
  accountState?: string;
  accountStateCheckedAt?: number;
  historicalName?: boolean;
  recoveryCheckedAt?: number;
  recoveryStatus?: string;
}

export interface RawStateEvent {
  type: string;
  state_key?: string;
  sender?: string;
  origin_server_ts?: number;
  content?: MatrixEventContent;
  unsigned?: MatrixUnsigned;
}

export interface RawRoom {
  room_id: string;
  state?: RawStateEvent[] | { events?: RawStateEvent[] };
  invite_state?: RawStateEvent[] | { events?: RawStateEvent[] };
  chunk?: MatrixEventLike[] | { events?: MatrixEventLike[] };
  timeline?: MatrixEventLike[] | { events?: MatrixEventLike[] };
  unread_notifications?: { notification_count?: number };
  membership?: string;
  summary?: { 'm.heroes'?: string[] };
  nativeName?: string;
  timestamp?: number;
  last_seq_id?: number | string;
  pendingInvite?: boolean;
  participantAccessDenied?: boolean;
}

export interface ConversationRecord {
  id: string;
  name: string;
  avatar: string;
  type: string;
  membership: string;
  unreadCount?: number;
  hidden: boolean;
  historicalName: boolean;
  accountUnavailable: boolean;
  accountState: string;
  aliases: string[];
  participantIds: string[];
  participants: string[];
  identities: ReturnType<() => Record<string, unknown>>[];
  status: string;
  identityPending: boolean;
  timestamp: number;
  lastSeq: string;
  href: string;
}

export interface CompactEventContent {
  body?: unknown;
  msgtype?: unknown;
  'm.relates_to'?: unknown;
  info?: { mimetype?: string; w?: number; h?: number };
  rcs_preview_url?: string;
  'm.new_content'?: CompactEventContent;
  redacts?: string;
  [key: string]: unknown;
}

export interface CompactEvent {
  event_id: string;
  room_id: string;
  type: string;
  sender: string;
  origin_server_ts?: number;
  seq_id?: number | string;
  content: CompactEventContent;
  redacts?: string;
  unsigned?: {
    'm.relations'?: {
      'm.thread': {
        count?: number;
        latest_event?: { origin_server_ts: number };
      };
    };
    redacted_because?: { event_id?: string };
  };
}

export interface CompactBatchItem {
  saved: CompactEvent;
  signature: string;
}

export interface CacheCoverage {
  complete: boolean;
  dateComplete: boolean;
  dates?: DateRangeInput;
}

export interface TrafficWaiter {
  resolve?: (value: TrafficResponse) => void;
  reject?: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  late?: boolean;
  owner?: string;
}

export interface TrafficResponse {
  id?: string;
  ok?: boolean;
  busy?: boolean;
  waitMs?: number;
  cooldown?: boolean;
  token?: string;
}

export interface StoreControlResponse {
  id?: string;
  owner?: string;
  ok?: boolean;
  busy?: boolean;
  token?: string;
  certified?: number;
  rooms?: Record<string, PersistedRoomCoverage>;
}

export interface DirectoryScan {
  rooms: Map<string, RawRoom>;
  cursor: string | null;
  seenCursors: Set<string>;
  finished: boolean;
  startedAt: number;
}

export interface ActivityScan {
  cursor: string | null;
  seen: Set<string>;
  records: Map<string, ConversationRecord>;
  finished: boolean;
}

export interface FreshRoomMeta {
  roomId: string;
  lastSeq: string;
  membership: string;
  timestamp: number;
}

export interface BackfillThreadState {
  root: string;
  count: number;
  dirty: boolean;
  latestTs: number;
  rootTs: number;
}

export interface BackfillRoomState {
  roomId: string;
  timestamp: number;
  headSeq: number | null;
  spans: Map<string, SpanMeta[]>;
  threads: Map<string, BackfillThreadState>;
  inaccessible: boolean;
  unknownCount: number;
  legacyComplete: boolean;
  legacyLatestId: string;
  headCursor: number | null;
  dateOrderUnsafe: boolean;
  activeScopes: number;
  queuedScopes: Set<string>;
}

export interface BackfillHeapItem {
  st: BackfillRoomState;
  parent: string;
  frontier: number;
}

export interface BackfillProgressInfo {
  done: boolean;
  frontier: number;
  needsHead?: boolean;
  cursor?: number | null;
  top?: SpanMeta | null;
}
