/* Shapes shared by the chat search content script (src/chat/content.ts). */

export type ChatKind = 'list' | 'messages';
export type SearchScope = 'people' | 'all';

export interface ChatIdentity {
  id: string;
  accountState?: string;
  accountStateCheckedAt?: number;
}

/** A conversation row, a stored message or a search hit: the chat records are one loose, optional-field shape. */
export interface ChatRecord {
  id: string;
  roomId?: string;
  name?: string;
  type?: string;
  avatar?: string;
  aliases?: string[];
  participants?: string[];
  participantIds?: string[];
  identities?: ChatIdentity[];
  identityPending?: boolean;
  accountUnavailable?: boolean;
  accountState?: string;
  historicalName?: boolean;
  membership?: string;
  status?: string;
  unreadCount?: unknown;
  timestamp?: number | string;
  text?: string;
  author?: string;
  authorSelf?: boolean;
  sender?: string;
  thread?: unknown;
  attachmentType?: string;
  attachmentMime?: string;
  attachmentPreview?: string;
  attachmentWidth?: number;
  attachmentHeight?: number;
  searchPreview?: { length?: number; start?: number; ranges?: unknown; link?: boolean };
  element?: HTMLElement;
  link?: HTMLElement;
}

export interface ChatMessage extends ChatRecord {
  element: HTMLElement;
}

export interface DateRange {
  from?: string;
  to?: string;
}

export interface DateBounds {
  start: number;
  end: number;
  active: boolean;
  invalid: boolean;
}

export interface QueryOptions {
  from?: string;
  wholeWord?: boolean;
  sort?: string;
  [key: string]: unknown;
}

export interface ParsedChatQuery {
  invalid: boolean;
  errors: string[];
  expr: ChatQueryNode;
  after: string[];
  before: string[];
}
export interface ChatQueryNode {
  type: string;
  child?: ChatQueryNode;
  children?: ChatQueryNode[];
}

export interface MessageSenderLabel {
  label: string;
  prefix: string;
}

export interface MessageIndexApi {
  rooms: Map<string, Map<string, ChatRecord>>;
  redacted: Map<string, Set<string>>;
  released: Set<string>;
  speakers?: Map<string, Map<string, unknown>>;
  upsert(
    room: string,
    messages: ChatRecord[],
    options?: {
      dom?: boolean;
      authoritative?: boolean;
      redacted?: string[];
      saved?: boolean;
      visitSaved?: (record: ChatRecord) => void;
    }
  ): void;
  replace(room: string, records: ChatRecord[], meta?: unknown): void;
  search(room: string, parsed: ParsedChatQuery, dates: DateRange, options: QueryOptions): ChatRecord[];
  drop(room: string): void;
  clear(): void;
  releaseSaved(room: string): void;
}

export interface ChatCoreApi {
  MessageIndex: new (limit?: number, onEvict?: (room: string) => void) => MessageIndexApi;
  parseQuery(query: string): ParsedChatQuery;
  matchesText(parsed: ParsedChatQuery, text: string, options?: { shortTermsWholeWord?: boolean }): boolean;
  highlightRanges?(text: string, query: string, options?: object): [number, number][] | null;
  ranges(text: string, query: string): [number, number][];
  dateBounds(dates: DateRange): DateBounds;
  prepareQuery(parsed: ParsedChatQuery, options?: object): (record: ChatRecord) => boolean;
  dayKey(timestamp: number | string | undefined): string;
  dayLabel(timestamp: number | string | undefined): string;
  keepSearchPreview(record: ChatRecord, parsed: ParsedChatQuery, options?: object): ChatRecord;
  mediaFlags(record: ChatRecord): number;
  mediaKinds: Record<string, number>;
  countMediaTypes(records: Iterable<ChatRecord>, query: string, options?: object): Record<string, number>;
  messageSender(record: ChatRecord, partner: Partial<ChatRecord>): MessageSenderLabel;
  messageTime(timestamp: number | string, options?: { sort?: string }): string;
  fullTimestamp(timestamp: number | string | undefined): string;
  compactTime?(value: number | string): string;
  searchExcerpt(
    record: ChatRecord,
    query: string,
    options: object
  ): { text: string; ranges: [number, number][] };
  sortRoomHits(hits: ChatRecord[], parsed: ParsedChatQuery, options?: QueryOptions): ChatRecord[];
}

export interface MountPoint {
  parent: Node;
  before: Node | null;
  ready?: boolean;
}

export interface ChatAdapterApi {
  selectors: {
    header: string;
    list: string;
    room: string;
    row: string;
    scroller: string;
  };
  chatNode?(node: Node): boolean;
  chatRoots(): Element[];
  structuralChatRoots?(roots: Element[]): Element[];
  query(selector: string, root?: ParentNode | null): HTMLElement | null;
  queryAll(selector: string, root?: ParentNode | null): HTMLElement[];
  text(node: Node | null | undefined): string;
  visible(node: Element): boolean;
  conversation(row: Element): ChatRecord;
  retainConversation?(entry: ChatRecord): ChatRecord;
  conversationNode?(record: ChatRecord, kind?: string): HTMLElement | null | undefined;
  searchToolbarHeight?(container: Element): number;
  roomKey(container: Element): string;
  messages(container: Element, options?: { includeNontext?: boolean }): ChatMessage[];
  mountPoint(container: Element, selector: string): MountPoint;
  syncSearchLayer?(container: Element, host: HTMLElement, selector: string): void;
  releaseSearchLayer?(host: HTMLElement): void;
  revealMessage(
    element: HTMLElement,
    query: string,
    options: QueryOptions,
    isCurrent: () => boolean
  ): boolean;
  watchJumpScroll(room: string, onScroll: () => void): () => void;
}

export interface ChatTools {
  suggestions?: HTMLElement;
  suggestionsAtBoundary?: boolean;
  controlButtons?: { filter?: HTMLElement; date?: HTMLElement };
  savedHits: ChatRecord[];
  senderChoicesCache: unknown;
  queryState?: { clear(): void };
  queryValue?(): string;
  completeDateOperator?(selection: unknown): boolean;
  sync?(): void;
  closeMenu?(): void;
  closeSuggestions?(): void;
  renderValueChoices?(): boolean;
  valuePicker?(): unknown;
  destroy?(): void;
}

export interface HiddenHeader {
  header: HTMLElement;
  width: number | undefined;
  display: string;
  priority: string;
}

export interface ImageViewport {
  element: HTMLElement;
  offset: number;
  scrollTop: number;
}

export interface RoomSnapshot {
  key: string;
  records: Map<string, ChatRecord> | ChatRecord[];
  media: Map<string, number>;
  days: Set<string>;
}

export interface RoomSavedRead {
  key: string;
  controller: AbortController;
  completed: boolean;
  promise?: Promise<void>;
}

export interface RoomItem {
  key: string;
  hit: ChatRecord;
  position: number;
  day: string | null;
  heading: boolean;
  rowHeight: number;
  offset: number;
  height: number;
}

export interface RoomMeasurement {
  hit: ChatRecord;
  context: string;
  height: number;
}

export interface ResultRow {
  result: HTMLButtonElement;
  copy: HTMLElement;
  name: HTMLElement;
  caption: HTMLElement;
  avatar: HTMLElement;
  preview?: HTMLElement;
  position?: number;
  signature?: string;
  image?: HTMLImageElement;
  avatarUrl?: string;
  avatarLabel?: string;
  measureContext?: string;
  measuredHit?: ChatRecord;
  measuredHeight?: number;
}

export interface RetainedList {
  owner: string;
  control: ControlLike;
}

/** What the controller and the module hooks use of a search control: a SearchControl or the unified list control. */
export interface ControlLike {
  container: HTMLElement;
  kind: ChatKind;
  host: HTMLElement;
  bar: HTMLElement;
  panel: HTMLElement;
  input: HTMLInputElement;
  room: string;
  complete: boolean;
  loading: boolean;
  notice: string;
  stoppedByUser: boolean;
  roomDiskMode: boolean;
  dateCompleteKey: string;
  nativeAppearance?: Record<string, string>;
  suspended?: boolean;
  owner?: string;
  listContext?: HTMLElement;
  cacheVersion?: number;
  suspend?(): void;
  resume(container: HTMLElement): void;
  sync(): void;
  render(): void;
  open(): void;
  cancelLoad(showNotice?: boolean): void;
  resetSaved(): void;
  ensureData(force?: boolean, reconcile?: boolean): unknown;
  scheduleResultsUpdate(): void;
  destroy(): void;
}

export interface ChatStartupSettingsResponse {
  ok?: boolean;
  settings?: { chatSearch?: boolean; fasterChatSync?: boolean };
}

export interface DirectoryChange {
  accountChanged?: boolean;
  fromStorage?: boolean;
  restored?: boolean;
  records?: ChatRecord[];
  accountStates?: { id: string; accountState?: string; accountStateCheckedAt?: number }[];
}

export interface SavedChange {
  contextInvalidated?: boolean;
  error?: string;
  statusOnly?: boolean;
  importing?: boolean;
  owner?: string | null;
  cleared?: boolean;
  changed?: boolean;
  roomIds?: string[];
}

export interface SavedSearchResult {
  owner: string;
  records: ChatRecord[];
  total: number;
  hasMore?: boolean;
  stats?: { rooms?: number; messages?: number };
  persistent?: boolean;
  importing?: boolean;
  savingError?: string;
  captureIncomplete?: boolean;
}

export interface SavedRoomResult {
  owner: string;
  records?: ChatRecord[];
  redacted?: string[];
}

export interface HistoryMeta {
  complete?: boolean;
  resumedFromStore?: boolean;
  redacted?: string[];
  dateComplete?: boolean;
  dates?: unknown;
}
export type HistoryRecords = ChatRecord[] & { historyMeta?: HistoryMeta };

/** A node viewed the way the composed-tree walks use it: the owning shadow host sits on getRootNode(). */
export interface ComposedNode {
  parentElement?: HTMLElement | null;
  host?: Element;
  getRootNode?(): { host?: Element };
}

/** A shadow root whose key listeners receive KeyboardEvent, as the browser delivers them. */
export interface KeyShadowRoot extends ShadowRoot {
  addEventListener(
    type: 'keydown',
    listener: (event: KeyboardEvent) => unknown,
    options?: boolean | AddEventListenerOptions
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions
  ): void;
}

export interface ComposedRoot {
  getRootNode(): { host?: HTMLElement } | undefined;
}

export interface ActivityPayload {
  owner?: string;
  roomMeta?: Record<string, { unreadCount?: number }>;
}

export interface HistoryChangedPayload {
  owner?: string;
  roomId?: string;
  evicted?: boolean;
  records?: ChatRecord[];
  redacted?: string[];
  complete?: boolean;
  dateInvalidated?: boolean;
  identityOnly?: boolean;
}

export interface ChatSettingsMessage {
  scope?: string;
  action?: string;
  settings?: { chatSearch?: boolean; fasterChatSync?: boolean };
}

export interface DataProgress {
  records?: ChatRecord[];
  redacted?: string[];
  label: string;
  loaded: number;
}

export type SvgPartAttributes = [string, string][];
export type SvgPart = [string, SvgPartAttributes];

export interface CollapsedControl {
  host: HTMLElement;
  restore: HTMLElement;
}
