/* Ambient declarations for the chat search globals: RCSCore (src/chat/search-core.ts),
   RCSDatePicker (src/chat/date-picker.ts) and RCSUnifiedSearch (src/chat/unified-search.ts). */

// --- RCSCore: query grammar, matching, ranking and message index -------------------------

// A node of a parsed search expression.
interface RCSQueryNode {
  type: string;
  text?: string;
  field?: string;
  value?: string;
  quoted?: boolean;
  legacy?: boolean;
  child?: RCSQueryNode;
  children?: RCSQueryNode[];
}

interface RCSParsedQuery {
  terms: string[];
  phrases: string[];
  excluded: string[];
  from: string[];
  after: string[];
  before: string[];
  hasLink: boolean;
  hasImage: boolean;
  hasFile: boolean;
  hasVideo: boolean;
  hasAudio: boolean;
  hasGif: boolean;
  invalid: boolean;
  errors: string[];
  expr: RCSQueryNode;
  hasOperators: boolean;
  explicitBoolean?: boolean;
  authors?: string[];
  subreddits?: string[];
}

interface RCSSearchTip {
  field?: string;
  syntax: string;
  meaning: string;
  example: string;
}

type RCSRange = [number, number];

interface RCSMatchOptions {
  wholeWord?: boolean;
  shortTermsWholeWord?: boolean;
}

interface RCSDateWindow {
  from?: string;
  to?: string;
}

interface RCSQueryOptions extends RCSMatchOptions {
  from?: string;
  dates?: RCSDateWindow;
  ignoreMedia?: boolean;
  sort?: string;
}

interface RCSConversation {
  owner?: string | null;
  name?: string | null;
  type?: string;
  participantIds?: readonly string[];
  participants?: readonly string[];
}

// Posts, comments and chat messages all go through the same matcher; every field is optional.
interface RCSMatchRecord {
  title?: string | null;
  body?: string | null;
  flair?: string | null;
  author?: string | null;
  subreddit?: string | null;
  domain?: string | null;
  url?: string | null;
  isSelf?: boolean | null;
  nsfw?: boolean | null;
  spoiler?: boolean | null;
  type?: string | null;
  created?: number | string | null;
  authorSelf?: boolean | null;
  authorAliases?: readonly string[];
  sender?: string | null;
  text?: string | null;
  timestamp?: number | string | null;
  at?: number | string | null;
  attachmentType?: string | null;
  attachmentMime?: string | null;
}

interface RCSSearchPreview {
  length: number;
  start: number;
  ranges: RCSRange[];
  link: boolean;
}

interface RCSMessageRecord extends RCSMatchRecord {
  id?: string;
  roomId?: string;
  provisional?: boolean;
  authoritative?: boolean | 'saved';
  avatar?: string;
  authorHistorical?: boolean;
  authorUnavailable?: boolean;
  thread?: unknown;
  threadRoot?: unknown;
  attachmentPreview?: unknown;
  attachmentWidth?: number;
  attachmentHeight?: number;
  searchPreview?: RCSSearchPreview;
  searchScore?: number;
}

interface RCSSenderInfo {
  self?: boolean;
  author?: string | null;
  sender?: string | null;
  aliases?: readonly string[];
}

type RCSPlanEvaluator = (
  folded: string,
  time: number,
  flags: number,
  senderInfo: RCSSenderInfo | null | undefined
) => boolean;

interface RCSCompiledPlan {
  invalid: boolean;
  impossible: boolean;
  parsed: RCSParsedQuery;
  structured: boolean;
  timeRange: { start: number; end: number; active: boolean };
  requiredNeedles: { needle: string; bounded: boolean }[];
  requiredMediaMask: number;
  fromMode: string;
  anySenders: string[] | null;
  roomPruneSenders: string[] | null;
  needsSenderIdentity: boolean;
  needsSenderInfo: boolean;
  matchIgnoreMedia: RCSPlanEvaluator;
  matchFinal: RCSPlanEvaluator;
}

interface RCSMessageUpsertOptions {
  dom?: boolean;
  authoritative?: boolean;
  redacted?: Iterable<string>;
  saved?: boolean;
  visitSaved?: (record: RCSMessageRecord) => void;
}

interface RCSMessageIndex {
  limit: number;
  rooms: Map<string, Map<string, RCSMessageRecord>>;
  redacted: Map<string, Set<string>>;
  released: Set<string>;
  onEvict: (room: string) => void;
  upsert(room: string, messages: readonly RCSMessageRecord[], options?: RCSMessageUpsertOptions): void;
  releaseSaved(room: string): void;
  drop(room: string): void;
  search(
    room: string,
    query: string | RCSParsedQuery,
    dates?: RCSDateWindow,
    options?: RCSQueryOptions
  ): RCSMessageRecord[];
  replace(
    room: string,
    messages: readonly RCSMessageRecord[],
    metadata?: { redacted?: Iterable<string> }
  ): void;
  clear(): void;
}

type RCSTimestamp = number | string | Date;

interface RCSCoreApi {
  searchTips(options?: { fields?: readonly string[] }): { tips: RCSSearchTip[]; note: string };
  normalize(value?: unknown): string;
  matches(text: unknown, query: unknown): boolean;
  ranges(text: string, query: string): RCSRange[];
  dateBounds(options?: RCSDateWindow): { start: number; end: number; active: boolean; invalid: boolean };
  parseQuery(query?: string, options?: { scopes?: readonly string[]; fields?: readonly string[] }): RCSParsedQuery;
  matchesText(parsed: RCSParsedQuery | string | null | undefined, text: unknown, options?: RCSMatchOptions): boolean;
  matchRecord(
    parsed: RCSParsedQuery | string | null | undefined,
    record?: RCSMatchRecord,
    options?: RCSMatchOptions
  ): boolean;
  toArchiveQuery(parsed: RCSParsedQuery | string | null | undefined): string;
  toRedditQuery(parsed: RCSParsedQuery | string | null | undefined): string;
  splitQuery(
    parsed: RCSParsedQuery | string | null | undefined,
    supported?:
      | Iterable<string>
      | { nodes?: readonly string[]; types?: readonly string[]; fields?: readonly string[] }
  ): { server: RCSParsedQuery; residual: boolean };
  prepareQuery(
    query?: RCSParsedQuery | string,
    options?: RCSQueryOptions,
    conversation?: RCSConversation
  ): (record: RCSMatchRecord) => boolean;
  compilePlan(query?: RCSParsedQuery | string | null, options?: RCSQueryOptions): RCSCompiledPlan;
  foldedValue(text: string): string;
  wordAt(folded: string, term: string, bounded?: boolean): boolean;
  requiresBoundary(term: string, options?: RCSMatchOptions): boolean;
  mediaKinds: Readonly<Record<'image' | 'gif' | 'link' | 'video' | 'audio' | 'file', number>>;
  mediaFlags(record: RCSMatchRecord): number;
  mediaQueryFlags(parsed: RCSParsedQuery): number;
  countMediaTypes(
    records: Iterable<RCSMatchRecord>,
    query?: RCSParsedQuery | string,
    options?: RCSQueryOptions,
    conversation?: RCSConversation
  ): Record<string, number>;
  matchesQuery(
    record: RCSMatchRecord,
    query?: RCSParsedQuery | string,
    options?: RCSQueryOptions,
    conversation?: RCSConversation
  ): boolean;
  highlightRanges(text: string, query?: RCSParsedQuery | string, options?: RCSMatchOptions): RCSRange[];
  relevanceScore(text: string, query?: RCSParsedQuery | string, options?: RCSMatchOptions): number;
  messageSender(
    record: RCSMatchRecord,
    conversation?: RCSConversation
  ): { self: boolean; group: boolean; label: string; prefix: string };
  excerpt(
    text: unknown,
    query?: RCSParsedQuery | string,
    options?: RCSMatchOptions & { max?: number }
  ): { text: string; ranges: RCSRange[] };
  keepSearchPreview<T extends RCSMessageRecord>(
    record: T,
    query: RCSParsedQuery | string,
    options?: RCSMatchOptions & { sort?: string }
  ): T;
  searchExcerpt(
    record: RCSMessageRecord,
    query: RCSParsedQuery | string,
    options?: RCSMatchOptions & { max?: number }
  ): { text: string; ranges: RCSRange[] };
  compactTime(timestamp: RCSTimestamp, now?: number): string;
  dayKey(timestamp: RCSTimestamp): string;
  dayLabel(timestamp: RCSTimestamp, now?: number): string;
  messageTime(timestamp: RCSTimestamp, options?: { sort?: string; now?: number }): string;
  fullTimestamp(timestamp: RCSTimestamp): string;
  sortRoomHits<T extends RCSMessageRecord>(
    hits: readonly T[],
    parsed: RCSParsedQuery | string,
    options?: { sort?: string; wholeWord?: boolean }
  ): T[];
  MessageIndex: new (limit?: number, onEvict?: (room: string) => void) => RCSMessageIndex;
}

declare var RCSCore: Readonly<RCSCoreApi> | undefined;

// --- RCSDatePicker ----------------------------------------------------------------------

interface RCSDatePickerSelection {
  mode: string;
  start: string;
  end: string;
}

interface RCSDatePickerBounds {
  from: string;
  to: string;
}

interface RCSDatePickerEdges {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface RCSDatePickerOptions {
  onChange?: (bounds: RCSDatePickerBounds, summary: string, applied?: RCSDatePickerSelection) => void;
  onClose?: (restoreFocus: boolean) => void;
  getBounds?: () => Partial<RCSDatePickerEdges> | null | undefined;
  getAnchor?: () => RCSDatePickerEdges | null | undefined;
  chatMode?: boolean;
  getAvailability?: () => { verified?: boolean; min?: string; max?: string; days?: Iterable<string> } | null | undefined;
}

interface RCSDatePickerInstance {
  applied: RCSDatePickerSelection;
  open: boolean;
  element: HTMLElement;
  show(mode?: string): void;
  close(restore?: boolean): void;
  reset(): void;
  compactSummary(): string;
}

interface RCSDatePickerConstructor {
  new (options?: RCSDatePickerOptions): RCSDatePickerInstance;
  styles: string;
  hosted(options: {
    anchor?: () => Element | null | undefined;
    toggles?: boolean;
    parent?: () => Element;
    label?: string;
    onChange?: (bounds?: { from?: string; to?: string }, summary?: string) => void;
    onClose?: (restore?: boolean) => void;
  }): RCSDatePickerInstance;
  toRange(bounds?: { from?: string; to?: string }): { from: string; to: string } | null;
  fromRange(range: RTFeedFilterDate | { from?: string; to?: string } | null | undefined): RCSDatePickerSelection;
}

declare var RCSDatePicker: RCSDatePickerConstructor | undefined;

// --- RCSMediaPreview / RCSGlobalSearchModel / RCSFilterRail / RCSAdapter / RCSMessages --

interface RCSMediaPreviewView {
  render(
    record: RCSMessageRecord,
    options?: { prefix?: string; compact?: boolean; owner?: string }
  ): HTMLElement;
  clear(): void;
}

interface RCSMediaPreviewApi {
  View: new (options?: {
    onResize?: (record: RCSMessageRecord) => void;
    onBeforeResize?: (thumb: Element) => void;
    onDimensions?: (patch: Record<string, unknown>) => unknown;
  }) => RCSMediaPreviewView;
  label(record: RCSMessageRecord): string;
  sourceURL(value: unknown): string;
  fitSize(dimensions?: { width?: number; height?: number } | null, compact?: boolean): { width: number; height: number };
  styles?: string;
  savedTitle(element: HTMLElement, record: RCSMessageRecord, owner: string, roomId?: string): void;
}

interface RCSGlobalSearchQueryState {
  readonly filters: RCSGlobalSearchFilter[];
  apply(kind: string, value: string): RCSGlobalSearchFilter | null;
  remove(key: string): boolean;
  clear(): void;
  ingestDraft(draft: string, options?: { commit?: boolean }): string;
  query(draft?: string): string;
}

interface RCSGlobalSearchModelApi {
  QueryState: new () => RCSGlobalSearchQueryState;
  matchPeople<T extends RCSGlobalSearchRecord>(
    records: RCSRecordSource<T>,
    draft?: string,
    options?: {
      filter?: string | ((record: T) => boolean);
      chatType?: string;
      status?: string;
      sort?: string | ((a: T, b: T) => number);
      wholeWord?: boolean;
      ignoreFields?: boolean;
    }
  ): T[];
  countPeople(
    records: RCSRecordSource<RCSGlobalSearchRecord>,
    draft?: string,
    options?: {
      filter?: string | ((record: RCSGlobalSearchRecord) => boolean);
      chatType?: string;
      status?: string;
      wholeWord?: boolean;
      ignoreFields?: boolean;
    }
  ): number;
  roomAllowed(record: RCSGlobalSearchRecord, options?: { chatType?: string; status?: string }): boolean;
  chatFilterCounts?(
    records: RCSRecordSource<RCSGlobalSearchRecord>,
    draft?: string,
    options?: { chatType?: string; status?: string; wholeWord?: boolean; ignoreFields?: boolean }
  ): {
    types: { all: number; direct: number; groups: number };
    statuses: { all: number; unread: number; requests: number; unavailable: number };
  };
  mediaTypes: readonly string[];
  queryFeedback(parsed: RCSParsedQuery): string;
}

declare var RCSGlobalSearchModel: Readonly<RCSGlobalSearchModelApi>;

interface RCSFilterRailApi {
  fit(rail: Element): void;
  release?(rail: Element): void;
  close?(): void;
  isOpen?(): boolean;
}

declare var RCSFilterRail: Readonly<RCSFilterRailApi> | undefined;

interface RCSAdapterConversation {
  id: string;
  name: string;
  avatar?: string;
  href?: string;
  element?: Element;
  [key: string]: unknown;
}

interface RCSAdapterMountPoint {
  parent: Element;
  before: ChildNode | null;
  header: Element | null;
  ready?: boolean;
}

interface RCSAdapterMessage {
  id: string;
  element: Element;
}

interface RCSAdapterApi {
  selectors: { row: string; room: string; [key: string]: string };
  chatRoots?(): (Element | ShadowRoot)[];
  queryAll(selector: string, root?: ParentNode): Element[];
  visible(element: Element | null | undefined): boolean;
  conversation(row: Element): RCSAdapterConversation;
  retainConversation?(entry: RCSAdapterConversation): RCSAdapterConversation;
  conversationNode?(record: { element?: Element }): Element | null | undefined;
  chatListMetrics?(container: Element): Record<string, string> | null;
  roomKey(room: Element): string;
  messages?(room: Element, options?: { includeNontext?: boolean }): RCSAdapterMessage[];
  mountPoint(container: Element, headerSelector: string): RCSAdapterMountPoint;
  syncSearchLayer?(container: Element, host: Element, headerSelector: string): void;
  releaseSearchLayer?(host: Element): void;
  revealMessage?(element: Element, query?: string, options?: object, isCurrent?: () => boolean): boolean;
  revealInScroller?(element: Element | null, scroller: Element, center?: boolean): void;
  watchJumpScroll?(roomId: string, cancel: () => void): () => void;
}

interface RCSCacheProgress {
  scanned: number;
  [key: string]: unknown;
}

interface RCSMessageSummary extends RCSMessageRecord {
  roomId: string;
  seq?: number;
  stale?: boolean;
  groupName?: string;
}

interface RCSMessagesStateEvent {
  contextInvalidated?: boolean;
  error?: string;
  chatSearchEnabled?: boolean;
  owner?: string;
  statusOnly?: boolean;
  importing?: boolean;
  cacheProgress?: RCSCacheProgress | null;
  cacheError?: string;
  savingPending?: boolean;
  cleared?: boolean;
  coverageChanged?: boolean;
  roomIds?: string[];
}

interface RCSMessagesSearchResult {
  owner?: string;
  total?: number;
  records?: RCSMessageRecord[];
  hasMore?: boolean;
  searchRevision?: number;
  searchRooms?: string[];
  matchedRooms?: number | string[];
  mediaCounts?: Record<string, number>;
  availableMediaTypes?: string[];
  coverage?: { complete?: boolean };
  savingError?: string;
  importing?: boolean;
  cacheProgress?: RCSCacheProgress | null;
  cacheError?: string;
  savingPending?: boolean;
}

interface RCSMessagesSummariesResult {
  owner?: string;
  importing?: boolean;
  cacheProgress?: RCSCacheProgress | null;
  cacheError?: string;
  savingPending?: boolean;
  summaries?: RCSMessageSummary[];
}

interface RCSMessagesApi {
  getSelfIdentity?(): { id?: string; avatar?: string; name?: string } | null;
  search(parameters: object): Promise<RCSMessagesSearchResult>;
  summaries?(): Promise<RCSMessagesSummariesResult>;
  coverage?(roomIds?: string[]): Promise<unknown>;
  isEnabled?(): boolean;
  subscribe(listener: (value: RCSMessagesStateEvent | null | undefined) => void): () => void;
  messageBodies?(ids: [string, string][], options?: { signal?: AbortSignal }): Promise<{
    owner?: string;
    bodies?: { text: string }[];
  }>;
  rememberImageDimensions?(patch: Record<string, unknown>): unknown;
}

declare var RCSMessages: Readonly<RCSMessagesApi> | undefined;

type RCSDirectorySearchApi = NonNullable<typeof RCSDirectory> & {
  getStartup?(): { pending?: boolean; entry?: { directoryComplete?: boolean } };
  load(
    force?: boolean,
    onProgress?: (progress: { records?: RCSDirectoryRenderedRecord[] }) => void
  ): { promise: Promise<RCSDirectoryRenderedRecord[]>; cancel(): void };
  classify?(source: string, ids: string[]): void;
};

interface RCSUnifiedSearchInstance {
  host: HTMLElement;
  container: Element;
  suspended?: boolean;
  suspend(): void;
  resume(container?: Element): void;
  sync(): void;
  destroy(): void;
}

interface RCSUnifiedSearchConstructor {
  new (
    container: Element,
    options?: { cache?: Map<string, RCSDirectoryRenderedRecord>; adapter?: RCSAdapterApi; version?: string }
  ): RCSUnifiedSearchInstance;
  decorateMessageControl(control: Record<string, unknown>, options?: { cache?: Map<string, RCSDirectoryRenderedRecord>; adapter?: RCSAdapterApi }): unknown;
  createRefreshButton(label: string, action: (event: MouseEvent) => void): HTMLButtonElement;
  createLoadingSkeleton(): HTMLDivElement;
}

declare var RCSUnifiedSearch: RCSUnifiedSearchConstructor | undefined;

interface Node {
  readonly host?: Element;
}
