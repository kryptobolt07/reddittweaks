/* Ambient types for the thread-visit history, unread-comment highlights, comment ergonomics, Recent Posts and
   viewed-posts modules under src/posts. */

// --- Thread visits (src/posts/thread-visits-model.ts) ---

interface RTThreadVisitEntry {
  count: number;
  visits: number[];
  lastVisit: number;
}

type RTThreadVisitLedger = { schema: 1; posts: Record<string, RTThreadVisitEntry> };

/** What storage or a message might hand over before it is normalized. */
type RTThreadVisitLedgerRaw = { posts?: unknown; schema?: unknown; [postId: string]: unknown };
type RTThreadVisitEntryRaw = { count?: unknown; visits?: unknown; lastVisit?: unknown };

interface RTThreadVisitLimits {
  retentionDays?: number;
  visitLimit?: number;
}

interface RTThreadVisitChangeOptions extends RTThreadVisitLimits {
  now?: number;
}

interface RTThreadVisitResult {
  ledger: RTThreadVisitLedger;
  entry: RTThreadVisitEntry | null;
  previousVisit: number;
  previousCount: number | null;
  previousVisits: number[];
  changed: boolean;
}

interface RTThreadVisitWriteResult {
  ledger: RTThreadVisitLedger;
  entry: RTThreadVisitEntry | null;
  changed: boolean;
}

interface RTThreadVisitTheme {
  readonly lightBg: string;
  readonly lightBorder: string;
  readonly lightBadgeBg: string;
  readonly lightBadgeText: string;
  readonly darkBg: string;
  readonly darkBorder: string;
  readonly darkBadgeBg: string;
  readonly darkBadgeText: string;
}

interface RTThreadVisitPreset {
  readonly id: string;
  readonly label: string;
  readonly ms: number;
}

interface RTThreadVisitsModelApi {
  readonly STORAGE_PREFIX: string;
  readonly MAX_ENTRIES_PER_OWNER: number;
  readonly DEFAULT_VISITS_PER_POST: number;
  readonly MAX_VISITS_PER_POST: number;
  readonly RETENTION_DAYS: readonly number[];
  readonly UNLIMITED_RETENTION: number;
  readonly RELATIVE_PRESETS: readonly RTThreadVisitPreset[];
  readonly THEMES: Readonly<Record<string, RTThreadVisitTheme>>;
  normalizePostId(raw: unknown): string;
  postIdFromPath(pathname: unknown): string;
  normalizeOwner(raw: unknown): string;
  storageKeyForOwner(owner: unknown): string;
  normalizeRetentionDays(value: unknown): number;
  retentionCutoff(value: unknown, now?: number): number;
  normalizeVisitLimit(value: unknown): number;
  normalizeEntry(
    raw: RTThreadVisitEntryRaw | null | undefined,
    options?: { visitLimit?: number; oldest?: number }
  ): RTThreadVisitEntry | null;
  normalizeLedger(
    raw: RTThreadVisitLedgerRaw | null | undefined,
    options?: { now?: number; retentionDays?: number; visitLimit?: number }
  ): RTThreadVisitLedger;
  recordVisit(
    ledger: RTThreadVisitLedgerRaw | null | undefined,
    rawPostId: unknown,
    options?: RTThreadVisitChangeOptions & { count?: unknown; isPermalink?: boolean }
  ): RTThreadVisitResult;
  markReadNow(
    ledger: RTThreadVisitLedgerRaw | null | undefined,
    rawPostId: unknown,
    options?: RTThreadVisitChangeOptions & { count?: unknown }
  ): RTThreadVisitWriteResult;
  creditSelfReply(
    ledger: RTThreadVisitLedgerRaw | null | undefined,
    rawPostId: unknown,
    options?: RTThreadVisitChangeOptions & { delta?: unknown; currentCount?: unknown }
  ): RTThreadVisitWriteResult;
  computeNewCount(entry: RTThreadVisitEntryRaw | null | undefined, currentCount: unknown): number;
  parseCreatedMs(raw: unknown): number;
  isCommentUnread(
    commentCreatedMs: number,
    cutoffMs: number,
    options?: { author?: string; selfUsername?: string; skipOwn?: boolean }
  ): boolean;
  formatRelativeDuration(targetMs: unknown, now?: number): string;
  formatShortDuration(targetMs: unknown, now?: number): string;
  buildHighlightCss(themeName?: string, unvisitedThemeName?: string): string;
}

declare var RTThreadVisitsModel: Readonly<RTThreadVisitsModelApi> | undefined;

// --- Thread visit store (src/posts/thread-visits-store.ts) ---

interface RTThreadVisitRow extends RTThreadVisitEntry {
  owner: string;
  post: string;
}

/** Ledgers kept as one storage value each by earlier builds. */
interface RTThreadVisitsLegacy {
  keys(): Promise<string[]>;
  get(keys: string[]): Promise<Record<string, RTThreadVisitLedgerRaw | undefined> | undefined>;
  remove(keys: string[]): Promise<void>;
}

interface RTThreadVisitsStoreOptions {
  indexedDB?: IDBFactory;
  now?: () => number;
  legacy?: RTThreadVisitsLegacy | null;
}

interface RTThreadVisitsStore {
  read(
    owner: string,
    posts: string[],
    options?: RTThreadVisitLimits
  ): Promise<Record<string, RTThreadVisitEntry>>;
  update<R extends RTThreadVisitWriteResult>(
    owner: string,
    post: string,
    change: (ledger: RTThreadVisitLedger) => R,
    options?: RTThreadVisitLimits & { max?: number }
  ): Promise<R>;
  prune(retentionDays?: number, isCurrent?: () => boolean): Promise<void>;
  trimVisits(visitLimit: number): Promise<void>;
  counts(): Promise<Record<string, number>>;
  clear(owner?: string): Promise<void>;
}

declare var RTThreadVisitsStore:
  | Readonly<{ create(options?: RTThreadVisitsStoreOptions): Readonly<RTThreadVisitsStore> }>
  | undefined;

// --- Thread visit broker (src/posts/thread-visits-broker.ts) ---

interface RTThreadVisitsMessage {
  scope?: string;
  action?: string;
  owner?: unknown;
  postId?: unknown;
  postIds?: unknown;
  count?: unknown;
  isPermalink?: boolean;
  delta?: unknown;
  currentCount?: unknown;
  entry?: RTThreadVisitEntry | null;
}

/** The answer to a thread-visit request; which fields are present depends on the action. */
interface RTThreadVisitsReply {
  ok: boolean;
  error?: string;
  contextInvalidated?: boolean;
  owner?: string;
  postId?: string;
  entry?: RTThreadVisitEntry | null;
  entries?: Record<string, RTThreadVisitEntry>;
  recorded?: boolean;
  disabled?: boolean;
  cleared?: boolean;
  incognitoSkipped?: boolean;
  previousVisit?: number;
  previousCount?: number | null;
  previousVisits?: number[];
  posts?: number;
  accounts?: number;
  byOwner?: Record<string, number>;
  retentionDays?: number;
}

/** The tab calls the broker makes; the shared browser type leaves tabs loose. */
interface RTThreadVisitsTabs {
  query(query: { url: string[] }): Promise<{ id?: number; incognito?: boolean }[]> | { id?: number; incognito?: boolean }[];
  sendMessage(
    id: number,
    message: Record<string, unknown>,
    options: { frameId: number }
  ): Promise<unknown> | unknown;
}

declare var RTThreadVisitsBroker:
  | Readonly<{ handle(message: RTThreadVisitsMessage, sender: RTMessageSender | undefined): Promise<RTThreadVisitsReply> }>
  | undefined;

// --- Viewed-posts History (src/posts/viewed-store.ts, src/posts/viewed-broker.ts) ---

/** A viewed post as the History row keeps it. */
interface RTViewedPost {
  fullname: string;
  id: string;
  title: string;
  subreddit: string;
  author: string;
  permalink: string;
  created: number;
  postType: string;
  over18: boolean;
  spoiler: boolean;
  score?: number;
  comments?: number;
  thumbnail?: string;
}

/** What a page sends before the store cleans it. */
interface RTViewedRaw {
  fullname?: string;
  id?: string;
  title?: string;
  subreddit?: string;
  author?: string;
  permalink?: string;
  created?: number;
  postType?: string;
  over18?: boolean;
  spoiler?: boolean;
  score?: number;
  comments?: number;
  thumbnail?: string;
}

/** One stored row: the post, its account and when it was opened (a seeded row has no real time). */
interface RTViewedRow extends RTViewedPost {
  owner: string;
  viewedAt: number;
  seeded?: boolean;
  recentNsfwOwner?: string;
}

type RTViewedItem = Omit<RTViewedRow, 'owner' | 'recentNsfwOwner'>;

interface RTViewedCursor {
  at: number;
  fullname: string;
  scanned: number;
}

interface RTViewedPage {
  items: RTViewedItem[];
  opened: Record<string, number>;
  next: RTViewedCursor | null;
}

interface RTViewedStoreOptions {
  indexedDB?: IDBFactory;
  now?: () => number;
}

interface RTViewedStoreApi {
  record(options: { owner: string; item: RTViewedRaw | undefined; limit: number }): Promise<boolean>;
  seed(options: { owner: string; items: RTViewedRaw[]; limit: number }): Promise<number>;
  load(options: { owner: string; limit: number }): Promise<RTViewedItem[]>;
  loadPage(options: {
    owner: string;
    before?: RTViewedCursor | null;
    nativeIds?: string[];
    limit: number;
    match?: (row: RTViewedRow) => boolean;
    listed?: (row: RTViewedRow) => boolean;
  }): Promise<RTViewedPage>;
  recent(options: {
    owner: string;
    ids?: string[];
    count?: number;
    after?: number;
  }): Promise<{ items: RTViewedItem[]; opened: Record<string, number> }>;
  trimAll(limit: number): Promise<void>;
  clear(options?: { owner?: string; over18?: boolean }): Promise<void>;
  counts(): Promise<Record<string, number>>;
}

declare var RTViewedStore:
  | Readonly<{
      create(options?: RTViewedStoreOptions): Readonly<RTViewedStoreApi>;
      clean(raw: RTViewedRaw | null | undefined): RTViewedPost | null;
    }>
  | undefined;

interface RTViewedMessage {
  scope?: string;
  action?: string;
  owner?: string;
  username?: string;
  item?: RTViewedRaw;
  items?: RTViewedRaw[];
  ids?: unknown;
  count?: unknown;
  nativeIds?: unknown;
  before?: RTViewedCursor | null;
  params?: unknown;
}

interface RTViewedReply {
  ok: boolean;
  error?: string;
  accounts?: Record<string, number>;
  cleared?: boolean;
  recorded?: boolean;
  items?: RTViewedItem[];
  opened?: Record<string, number>;
  next?: RTViewedCursor | null;
  limit?: number;
  since?: number;
}

declare var RTViewedBroker:
  | Readonly<{
      handle(message: RTViewedMessage, sender: RTMessageSender | undefined): Promise<RTViewedReply>;
    }>
  | undefined;

// Provisional: provided by extension/removal-broker.js (own-removal workstream)
declare var RTRemovalBroker:
  | {
      verify(
        sender: RTMessageSender | undefined,
        username: string | undefined
      ): Promise<{ owner: string } | null | undefined>;
    }
  | undefined;

// --- Recent Posts (src/posts/recent-posts.ts) ---

declare var __rtRecentPostsTest: boolean | undefined;

interface RTRecentOptions {
  doc?: Document;
  send?: (message: RTViewedMessage) => Promise<RTViewedReply | null>;
  observe?: boolean;
}

interface RTRecentInstance {
  configure(settings: Partial<RTSettings> | null | undefined): void;
  sync(): void;
  render(el: Element): Promise<void>;
  stop(): void;
  destroy(): void;
}

declare var RTRecentPosts:
  | Readonly<{ Recent: { new (options?: RTRecentOptions): RTRecentInstance } }>
  | undefined;

// --- Comment ergonomics model (src/posts/comment-ergonomics-model.ts) ---

interface RTCommentJumpItem {
  el?: Element | null;
  top: number;
}

interface RTCommentErgonomicsModelApi {
  readonly PALETTES: Readonly<Record<string, readonly string[]>>;
  buildThreadlineCss(theme: string | null | undefined, cvd?: boolean): string;
  isPostPage(pathname: unknown): boolean;
  postIdOf(pathname: unknown): string;
  permalinkCommentId(pathname: unknown): string;
  isCommentPermalink(pathname: unknown, search?: unknown): boolean;
  draftKey(pathname: unknown): string;
  isAutoModOrPinnedBot(commentEl: Element | null | undefined): boolean;
  previewSnippet(text: unknown, maxLen?: number): string;
  findJumpTarget(
    items: RTCommentJumpItem[] | null | undefined,
    currentY: number,
    direction: number,
    offset?: number
  ): Element | null;
  siblingComments(allComments: Element[] | null | undefined, currentEl: Element | null | undefined): Element[];
}

declare var RTCommentErgonomicsModel: Readonly<RTCommentErgonomicsModelApi> | undefined;

// --- Comment ergonomics runtime (src/posts/comment-ergonomics.ts) ---

declare var __rtCommentErgonomicsTest: boolean | undefined;

type RTCommentErgonomicsSettings = Pick<
  RTSettings,
  | 'commentThreadlines'
  | 'commentThreadlinesCvd'
  | 'commentJump'
  | 'commentJumpSide'
  | 'backToTop'
  | 'collapseAutoMod'
  | 'collapseChildComments'
  | 'autoLoadMoreComments'
  | 'betterComposer'
>;

interface RTCommentErgonomicsOptions {
  win?: Window & typeof globalThis;
  doc?: Document;
  readSettings?: () => Promise<Partial<RTSettings> | null> | Partial<RTSettings> | null;
  observe?: boolean;
}

interface RTCommentErgonomicsInstance {
  readonly settings: RTCommentErgonomicsSettings;
  readonly ready: Promise<unknown>;
  configure(raw: Partial<RTSettings> | null | undefined): RTCommentErgonomicsSettings;
  destroy(): void;
}

declare var RTCommentErgonomics:
  | Readonly<{ Controller: { new (options?: RTCommentErgonomicsOptions): RTCommentErgonomicsInstance } }>
  | undefined;

// Provisional: provided by extension/smooth-scroll.js
declare var RTSmoothScroll: { reveal?(el: Element): void } | undefined;

type RTCommentComposerField = HTMLElement & { value?: string };

interface RTCommentPillParts {
  prevSibling: HTMLButtonElement;
  prevRoot: HTMLButtonElement;
  nextRoot: HTMLButtonElement;
  nextSibling: HTMLButtonElement;
  sep: HTMLSpanElement;
  toTop: HTMLButtonElement;
}

// --- Unread comments (src/posts/unread-comments.ts) ---

declare var __rtUnreadCommentsTest: boolean | undefined;

interface RTUnreadCommentsInstance {
  readonly settings: Readonly<Record<string, unknown>>;
  readonly ready: Promise<unknown>;
  configure(raw: Partial<RTSettings> | null | undefined, options?: { provisional?: boolean }): unknown;
  handleBrokerBroadcast(
    message: { scope?: string; action?: string; owner?: string; postId?: string; entry?: RTThreadVisitEntry | null },
    sender?: RTMessageSender
  ): void;
  destroy(): void;
}

declare var RTUnreadComments:
  | Readonly<{
      Controller: { new (options?: object): RTUnreadCommentsInstance };
      detectOwner(doc: Document): string;
      detectSelfUsername(doc: Document): string;
      readCardPostId(card: Element): string;
      readCardCommentCount(card: Element): number | null;
    }>
  | undefined;
