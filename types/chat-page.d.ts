// Globals assigned by the chat page modules (src/chat/chat-filter-rail.ts and siblings).
interface RCSFilterRailApi {
  fit(rail: HTMLElement | null | undefined): void;
  release(rail: HTMLElement | null | undefined): void;
  close(): void;
  isOpen(): boolean;
}
declare var RCSFilterRail: Readonly<RCSFilterRailApi> | undefined;

interface RCSRoomHeaderActionsInstance {
  sync(knownWidth?: number): void;
  destroy(): void;
}
declare var RCSRoomHeaderActions:
  | {
      attach(
        container: HTMLElement,
        options?: { adapter?: { selectors?: { header?: string } } }
      ): RCSRoomHeaderActionsInstance;
    }
  | undefined;

interface RCSMediaDimensions {
  width?: number;
  height?: number;
}
interface RCSMediaRecord {
  id?: string;
  roomId?: string;
  timestamp?: number | string;
  text?: string;
  searchPreview?: unknown;
  attachmentMime?: string;
  attachmentPreview?: string;
  attachmentWidth?: number;
  attachmentHeight?: number;
}
interface RCSImageDimensionPatch {
  owner: string;
  roomId: string;
  eventId: string;
  preview: string;
  width: number;
  height: number;
}
interface RCSMediaPreviewView {
  size(thumb: HTMLElement, record: RCSMediaRecord, compact: boolean, beforeResize?: boolean): boolean;
  remember(thumb: HTMLElement): void;
  render(record: RCSMediaRecord, options?: { prefix?: string; compact?: boolean; owner?: string }): HTMLElement;
  clear(): void;
}
declare var RCSMediaPreview:
  | Readonly<{
      View: new (options?: {
        onResize?: (record: RCSMediaRecord) => void;
        onBeforeResize?: (thumb: HTMLElement) => void;
        onDimensions?: (patch: RCSImageDimensionPatch) => unknown;
      }) => RCSMediaPreviewView;
      label(record: RCSMediaRecord): string;
      sourceURL(value: unknown): string;
      fitSize(
        dimensions: RCSMediaDimensions | null | undefined,
        compact?: boolean
      ): { width: number; height: number };
      styles: string;
      savedTitle(
        element: HTMLElement,
        record: RCSMediaRecord,
        owner: string | undefined,
        roomId?: string
      ): void;
    }>
  | undefined;

// Provisional: provided by extension/message-cache-client.js (saved-message client).
interface RCSMessagesApi {
  getSelfIdentity(): { id: string } | null;
  ready(): Promise<unknown>;
  search(parameters: {
    query: string;
    dates: import('../src/chat/content/types').DateRange;
    limit: number;
    offset: number;
    retryWrites?: boolean;
  }): Promise<import('../src/chat/content/types').SavedSearchResult>;
  room(
    roomId: string,
    options?: {
      signal?: AbortSignal;
      onRecords?: (records: import('../src/chat/content/types').ChatRecord[]) => void;
    }
  ): Promise<import('../src/chat/content/types').SavedRoomResult>;
  messageBodies(
    ids: [string, string][],
    options?: { signal?: AbortSignal }
  ): Promise<{ owner: string; bodies?: { text: string }[] }>;
  stats(): Promise<unknown>;
  summaries(): Promise<unknown>;
  coverage(roomIds?: string[]): Promise<unknown>;
  markInaccessible(roomId: string, status: unknown): Promise<unknown>;
  updateHeads(heads: unknown): Promise<unknown>;
  backfillLease(op: string, token?: string): Promise<unknown>;
  rememberImageDimensions(patch: RCSImageDimensionPatch): Promise<unknown>;
  flush(): Promise<unknown>;
  setEnabled(value: boolean): void;
  isEnabled(): boolean;
  subscribe(listener: (value: import('../src/chat/content/types').SavedChange) => void): () => void;
}
declare var RCSMessages: Readonly<RCSMessagesApi> | undefined;

// Provisional: provided by src/chat/chat-startup.ts (declared there through a globalThis cast only).
declare var RCSChatStartup:
  | Readonly<{
      check(roots: Element[]): void;
      stop?(): void;
      getSettings?(): Promise<import('../src/chat/content/types').ChatStartupSettingsResponse> | undefined;
      finishSettings?(): void;
    }>
  | undefined;

// Provisional: provided by src/chat/global-search-model.ts (declared there through a globalThis cast only).
declare var RCSGlobalSearchModel:
  | Readonly<{
      queryFeedback?(parsed: import('../src/chat/content/types').ParsedChatQuery): string;
    }>
  | undefined;

// Provisional: provided by extension/unified-search.js (the list control and the room query tools).
declare var RCSUnifiedSearch:
  | (new (
      container: HTMLElement,
      options: {
        cache: Map<string, import('../src/chat/content/types').ChatRecord>;
        adapter: import('../src/chat/content/types').ChatAdapterApi;
        version: string;
      }
    ) => import('../src/chat/content/types').ControlLike) & {
      createLoadingSkeleton?(): HTMLElement;
      createRefreshButton?(label: string, handler: null): HTMLButtonElement;
      decorateMessageControl?(
        control: object,
        options: {
          cache: Map<string, import('../src/chat/content/types').ChatRecord>;
          adapter: import('../src/chat/content/types').ChatAdapterApi;
        }
      ): import('../src/chat/content/types').ChatTools;
    }
  | undefined;

// Assigned by src/chat/content.ts.
declare var RCSContent: Readonly<{ setEnabled(next: unknown): void; isEnabled(): boolean }> | undefined;

interface RCSHistoryStoreApi {
  rooms: Map<string, RCSHistoryRoom>;
}

interface Window {
  credentialless?: boolean;
  __rcsTrafficTimeoutMs?: number | string;
}
declare var __rcsStarted: boolean | undefined;

interface RCSChatOwnershipApi {
  beforeStart(client: unknown): Promise<void> | null;
  emptyCache(idb?: IDBFactory): Promise<boolean>;
  track(client: unknown): void;
  foreign(client: unknown): boolean;
  owns(client: unknown, roomId: string, events?: unknown[]): boolean;
  confirm(client: unknown, roomId: string): boolean;
  held(client: unknown): string[];
  needsCheck(client: unknown): boolean;
  checked(client: unknown): void;
  readonly LAST: string;
  readonly ROOMS: string;
  readonly CLEAR_MS: number;
  readonly RELEASE_MS: number;
}
declare var RCSChatOwnership: Readonly<RCSChatOwnershipApi>;

interface RCSNativeIdentitiesApi {
  update(ctx: import('../src/chat/page-bridge/types').BridgeContext, request: Record<string, unknown>): { hooks: number } | undefined;
  clear(): void;
  configure(
    getContext: () => import('../src/chat/page-bridge/types').RawBridgeContext,
    bindEvent: (host: import('../src/chat/page-bridge/types').RsHostElement) => void
  ): void;
  setClient(client: import('../src/chat/page-bridge/types').MatrixClient | null): void;
}
declare var RCSNativeIdentities: Readonly<RCSNativeIdentitiesApi>;

interface DocumentEventMap {
  'rcs-conversation-activity': CustomEvent<string>;
  'rcs-history-changed': CustomEvent<string>;
  'rcs-chat-present': Event;
  'rcs-chat-starting': Event;
  'rcs-chat-sync-ready': Event;
  'rcs-chat-sync-settings': CustomEvent<boolean>;
  'rcs-message-cache-listening': CustomEvent<string>;
  'rcs-traffic-response': CustomEvent<string>;
  'rcs-message-cache-reset': CustomEvent<string>;
  'rcs-message-cache-rejected': CustomEvent<string>;
  'rcs-v2-request': CustomEvent<string>;
  'rcs-store-control-response': CustomEvent<string>;
  'rcs-message-cache-flushed': CustomEvent<string>;
}
