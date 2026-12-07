/* Ambient type declarations for Reddit Tweaks core runtime, worker contracts,
   WebExtension APIs, and local Node repository scripts. */

// --- WebExtension APIs (Chromium + Firefox MV3) ---

interface RTMessageSender {
  id?: string;
  url?: string;
  origin?: string;
  frameId?: number;
  documentId?: string;
  tab?: {
    id?: number;
    url?: string;
    windowId?: number;
    incognito?: boolean;
    active?: boolean;
  };
}

interface RTStorageChange {
  oldValue?: any;
  newValue?: any;
}

interface RTStorageArea {
  get(keys?: string | string[] | Record<string, any> | null): Promise<Record<string, any>>;
  set(items: Record<string, any>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
  clear(): Promise<void>;
}

interface RTBrowserEvent<TListener extends (...args: any[]) => any> {
  addListener(callback: TListener): void;
  removeListener?(callback: TListener): void;
  hasListener?(callback: TListener): boolean;
}

type RTMessageListener = (
  message: any,
  sender: RTMessageSender,
  sendResponse: (response?: any) => void
) => boolean | Promise<any> | void;

interface RTExtensionAPI {
  runtime: {
    id?: string;
    lastError?: { message?: string };
    getURL(path: string): string;
    getManifest(): Record<string, any>;
    sendMessage(message: any): Promise<any>;
    onMessage: RTBrowserEvent<RTMessageListener>;
  };
  storage: {
    local: RTStorageArea;
    session?: RTStorageArea;
    sync?: RTStorageArea;
    onChanged: RTBrowserEvent<(changes: Record<string, RTStorageChange>, areaName: string) => void>;
  };
  tabs?: Record<string, any>;
  cookies?: Record<string, any>;
  downloads?: Record<string, any>;
  notifications?: Record<string, any>;
  contextMenus?: Record<string, any>;
  permissions?: Record<string, any>;
  scripting?: Record<string, any>;
  alarms?: Record<string, any>;
  declarativeNetRequest?: Record<string, any>;
}

declare var chrome: RTExtensionAPI;
declare var browser: RTExtensionAPI | undefined;
declare function importScripts(...urls: string[]): void;

// --- Baseline Navigation API (Chromium / modern browsers) ---

interface RTNavigationHistoryEntry {
  readonly id?: string;
  readonly key?: string;
  readonly index: number;
  readonly url: string | null;
  readonly sameDocument: boolean;
}

interface RTNavigationTransition {
  readonly navigationType: 'push' | 'replace' | 'reload' | 'traverse';
  readonly from: RTNavigationHistoryEntry;
}

interface RTNavigationEvent extends Event {
  readonly navigationType?: 'push' | 'replace' | 'reload' | 'traverse';
  readonly destination?: { readonly url: string };
  readonly from?: RTNavigationHistoryEntry;
}

interface RTNavigationAPI extends EventTarget {
  readonly currentEntry: RTNavigationHistoryEntry | null;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly transition: RTNavigationTransition | null;
  entries(): RTNavigationHistoryEntry[];
}

interface Window {
  navigation?: RTNavigationAPI;
  SML?: {
    load?(chunks: string[], prefix: string, mode: string): Promise<unknown>;
  };
}

interface Navigator {
  getAutoplayPolicy?(
    target: 'mediaelement' | 'audiocontext' | HTMLMediaElement
  ): 'allowed' | 'allowed-muted' | 'disallowed';
}

// --- Settings Schema & Contracts ---

type RTNavMode = 'default' | 'scroll' | 'hidden';
type RTMediaStartMode = 'default' | 'autoplay' | 'preview' | 'play';
type RTHistoryLimit = 20 | 100 | 500 | 1000 | 5000 | 0;
type RTUnreadRetentionDays = 7 | 30 | 90 | -1;

interface RTVideoSettings {
  videoStart: RTMediaStartMode;
  embedStart: RTMediaStartMode;
  gifStart: RTMediaStartMode;
  mediaClickAction: 'default' | 'inline' | 'open' | 'fullscreen';
  clickAudio: 'muted' | 'unmute';
  embedBlockLinks: 'off' | 'feed' | 'posts' | 'both';
  singleVideo: boolean;
  volumeMemory: boolean;
  videoScrollAway: 'default' | 'pause' | 'mini';
  videoOpenPost: 'default' | 'position' | 'start';
  cardClickAudio: 'keep' | 'muted' | 'unmute';
  videoDirectOpen: 'default' | 'muted' | 'sound' | 'paused';
  holdFor2x: boolean;
  loopPolicy: 'default' | 'always' | 'never' | 'short';
  streamQuality: 'auto' | 'max' | 'saver';
}

interface RTSettings extends RTVideoSettings {
  postDiscovery: boolean;
  feedControls: boolean;
  blockedProfiles: boolean;
  blockedAuthors: boolean;
  signedOutSearch: boolean;
  signedOutOverview: boolean;
  signedOutComments: boolean;
  archiveDiscovery: boolean;
  restoreDeletedContent: boolean;
  subredditArchive: boolean;
  subredditArchiveAutomatic: boolean;
  visualSearch: boolean;
  visualSearchPostMenu: boolean;
  visualClick: 'post' | 'viewer' | 'inline';
  visualSearchMediaButton: boolean;
  visualNsfw: boolean;
  reverseImageSearch: boolean;
  reverseEntry: 'both' | 'menu' | 'lens';
  reverseCopyFrame: 'manual' | 'off';
  reverseGoogle: boolean;
  reverseBing: boolean;
  reverseYandex: boolean;
  reverseTineye: boolean;
  reverseSaucenao: boolean;
  reverseTracemoe: boolean;
  reverseCopyseeker: boolean;
  reverseAscii2d: boolean;
  reverseIqdb: boolean;
  reverseAnimetrace: boolean;
  reverseImgops: boolean;
  reverseFotoforensics: boolean;
  cleanShareLinks: boolean;
  stopAutoTranslation: boolean;
  commentThreadlines: 'off' | 'classic' | 'muted' | 'autumn';
  commentThreadlinesCvd: boolean;
  commentJump: 'off' | 'easy' | 'pro';
  commentJumpSide: 'right' | 'left';
  backToTop: boolean;
  backForwardLoadingBar: boolean;
  collapseAutoMod: boolean;
  collapseChildComments: boolean;
  autoLoadMoreComments: boolean;
  betterComposer: boolean;
  cardTextSelect: boolean;
  unreadComments: boolean;
  unreadFeedBadge: boolean;
  unreadDimVisited: 'visited' | 'accent' | 'dim' | 'both' | 'off';
  unreadUnvisitedTheme: 'match' | 'gold' | 'amber' | 'teal' | 'blue';
  unreadBadgeHome: boolean;
  unreadBadgeSubreddits: boolean;
  unreadBadgeProfiles: boolean;
  unreadBadgeSearch: boolean;
  unreadMarkHome: boolean;
  unreadMarkSubreddits: boolean;
  unreadMarkProfiles: boolean;
  unreadMarkSearch: boolean;
  unreadDefaultMode: 'lastVisit' | '15m' | '1h' | '6h' | '24h' | 'off';
  unreadTheme: 'gold' | 'amber' | 'teal' | 'blue';
  unreadSkipOwn: boolean;
  unreadTrackPrivate: boolean;
  unreadRetentionDays: RTUnreadRetentionDays;
  unreadVisitLimit: number;
  contentMuting: boolean;
  muteCommentAction: 'placeholder' | 'collapse' | 'hide';
  muteCommentReplies: 'keep' | 'collapse' | 'hide';
  muteShowPeek: boolean;
  muteHidePostBody: boolean;
  muteSelection: boolean;
  muteHome: boolean;
  muteSubreddits: boolean;
  muteProfiles: boolean;
  muteSearch: boolean;
  muteComments: boolean;
  modUnapprovedFilter: boolean;
  raffles: boolean;
  downloadMedia: boolean;
  ownRemoval: boolean;
  removalCheckRecent: boolean;
  removalCheckOlder: boolean;
  removalFollowUps: boolean;
  removalCheckBrowsing: boolean;
  removalCheckOnOpen: boolean;
  removalCheckOnScroll: boolean;
  removalShowCardStatus: boolean;
  removalNotifications: boolean;
  removalNotify: boolean;
  historyLimit: RTHistoryLimit;
  historyNsfw: boolean;
  historyNsfwTab: boolean;
  historyNsfwRecent: boolean;
  smoothFeeds: boolean;
  smoothHome: boolean;
  smoothSubreddits: boolean;
  smoothProfiles: boolean;
  smoothSearch: boolean;
  smoothComments: boolean;
  hideMatureOverlay: boolean;
  revealNsfwPostMedia: boolean;
  chatSearch: boolean;
  fasterChatSync: boolean;
  navHome: RTNavMode;
  navFeeds: RTNavMode;
  navCommunity: RTNavMode;
  navPost: RTNavMode;
  navProfile: RTNavMode;
  navSearch: RTNavMode;
}

interface RTSettingsSchemaEntry<T = any> {
  readonly type: 'boolean' | 'enum' | 'number' | 'integer';
  readonly default: T;
  readonly values?: readonly T[];
  readonly min?: number;
  readonly max?: number;
  readonly bootMirror?: boolean;
  readonly group?: string;
  readonly normalize?: (raw: Record<string, any> | null | undefined, entry: RTSettingsSchemaEntry<T>) => T;
}

type RTSettingsSchema = Readonly<Record<string, RTSettingsSchemaEntry>>;

interface RTSettingsRegistry {
  readonly SETTINGS_SCHEMA: RTSettingsSchema;
  readonly SETTINGS_DEFAULTS: Readonly<RTSettings>;
  readonly VIDEO_DEFAULTS: Readonly<RTVideoSettings>;
  readonly BOOT_SETTING_KEYS: ReadonlySet<string>;
  normalizeSettings(raw?: Record<string, any> | null): RTSettings;
  videoSettings(raw?: Record<string, any> | null): RTVideoSettings;
}

// --- Core Runtime Namespaces ---

interface RTRuntime extends RTSettingsRegistry {
  readonly SETTINGS_STORAGE_KEY: 'rt-settings-v1';
  readonly HISTORY_LIMITS: readonly RTHistoryLimit[];
  deriveSettingsRegistry(schema: RTSettingsSchema): RTSettingsRegistry;
  account(doc?: Document): string;
  accountFromApp(app: Element | null | undefined): string;
  parseHtml(html: string, doc?: Document | null): Document;
  parseElement(doc: Document | null | undefined, html: string): Element | null;
}

interface RTSettingsMeta {
  sync: boolean;
  source: 'worker' | 'cache' | 'mirror' | 'change';
}

interface RTSettingsResponse {
  ok: boolean;
  settings: RTSettings | null;
  [key: string]: any;
}

interface RTObserverBatch {
  added: Element[];
  removed: Element[];
}

interface RTWatchSelectorOptions {
  onAdd?: (element: Element) => void;
  onRemove?: (element: Element) => void;
  existing?: boolean;
}

interface RTRouteDetail {
  href: string;
  pathname: string;
  search: string;
  hash: string;
  prevHref: string;
  navType: string;
}

interface RTCore {
  readonly BOOT_KEY: string;
  readonly settings: Readonly<{
    readSync(): Partial<RTSettings> | null;
    writeSync(raw: Record<string, any> | null | undefined): boolean;
    getResponse(): Promise<RTSettingsResponse>;
    get(): Promise<RTSettings | null>;
    subscribe(fn: (settings: Partial<RTSettings> | null, meta: RTSettingsMeta) => void): () => void;
  }>;
  readonly observer: Readonly<{
    subscribe(fn: (batch: RTObserverBatch) => void): () => void;
    subscribeRecords(fn: (records: MutationRecord[]) => void, attributeFilter?: readonly string[]): () => void;
    watchSelector(selector: string, options?: RTWatchSelectorOptions): () => void;
  }>;
  readonly routes: Readonly<{
    subscribe(fn: (detail: RTRouteDetail) => void): () => void;
  }>;
  adoptStyles(
    doc: Document | null | undefined,
    id: string,
    cssText: string | null | undefined
  ): CSSStyleSheet | HTMLStyleElement | null;
  account(doc?: Document): string;
  parseElement(doc: Document | null | undefined, html: string): Element | null;
}

// --- Service Worker Contracts ---

type RTBackgroundHandler = (
  message: any,
  sender: RTMessageSender,
  reply: (value?: any) => void
) => boolean | void;

interface RTBackground {
  register(scope: string, handler: RTBackgroundHandler): void;
  registerFallback(handler: RTBackgroundHandler): void;
  dispatch(message: any, sender: RTMessageSender, respond: (value?: any) => void): boolean;
  isOwnSender(sender: RTMessageSender | null | undefined): boolean;
  registeredScopes(): string[];
}

interface RTWorkerSettings {
  get(): Promise<RTSettings>;
}

// --- Post Model Contracts ---

type RTSurface = 'home' | 'subreddits' | 'profiles' | 'search' | 'comments';
type RTPostType =
  | 'text'
  | 'textmedia'
  | 'poll'
  | 'image'
  | 'gif'
  | 'video'
  | 'gallery'
  | 'link'
  | 'embed'
  | 'crosspost';

interface RTSettingsConflictRule {
  readonly target: string;
  readonly by: string;
  readonly kind: 'scoped' | 'paused';
  readonly when: (settings: RTSettings) => boolean;
  readonly message: string;
  readonly overrideValue?: any;
}

interface RTSettingsConflict {
  target: string;
  by: string;
  kind: 'scoped' | 'paused';
  message: string;
  overrideValue?: any;
}

interface RTMediaImageItem {
  url: string;
  kind: 'image' | 'preview' | 'thumbnail';
  width?: number;
  height?: number;
}

interface RTMediaVideoItem {
  kind: 'video';
  hls: string;
  dash: string;
  fallback: string;
  poster: string;
  hasAudio: boolean | null;
  width?: number;
  height?: number;
  duration?: number;
}

type RTMediaItem = RTMediaImageItem | RTMediaVideoItem;

interface RTFlairRichtextItem {
  e: 'text' | 'emoji';
  t?: string;
  u?: string;
}

interface RTCrosspost {
  id: string;
  subreddit: string;
  author: string;
  title: string;
  permalink: string;
  created: number;
  score: number;
  numComments: number;
  media: RTMediaItem[];
}

interface RTPoll {
  options: Array<{ text: string; votes: number | null }>;
  totalVotes: number;
  closed: boolean;
}

interface RTOembed {
  provider: string;
  title: string;
  thumbnail: string;
}

interface RTNormalizedPost {
  id: string;
  fullname: string;
  author: string;
  subreddit: string;
  title: string;
  body: string;
  created: number;
  permalink: string;
  url: string;
  thumbnail: string;
  media: RTMediaItem[];
  over18: boolean;
  spoiler: boolean;
  score: number;
  comments: number;
  status: 'available' | 'deleted' | 'removed' | 'unknown';
  source: 'reddit' | 'arctic-shift';
  bodySource: 'reddit' | 'arctic-shift';
  postType?: RTPostType;
  flair?: string;
  flairBg?: string;
  flairTextColor?: 'light' | 'dark' | '';
  flairRichtext?: RTFlairRichtextItem[];
  stickied?: boolean;
  locked?: boolean;
  distinguished?: 'moderator' | 'admin';
  crosspost?: RTCrosspost;
  poll?: RTPoll;
  oembed?: RTOembed;
  domain?: string;
  subredditIcon?: string;
  subredditColor?: string;
  postScore?: number;
  postComments?: number;
  bodyMedia?: RTMediaImageItem[];
  isSelf?: boolean;
  archiveStatus?: 'available' | 'deleted' | 'removed' | 'unknown';
  archiveRemovedBy?: 'moderator' | 'reddit' | 'automod_filtered' | '';
  archiveDeletedLater?: boolean;
  retrieved?: number;
  bodyHtml?: string;
  archiveAvailable?: boolean;
  archivedBody?: string;
  archivedBodySource?: 'arctic-shift';
  archiveAuthor?: string;
  archivedBodyHtml?: string;
  visible?: boolean;
  outsideVisibleFeed?: boolean;
  kind?: string;
}

interface RTNormalizedComment extends RTNormalizedPost {
  kind: 'comment';
  linkId: string;
  parentId: string;
  isSubmitter?: boolean;
  edited?: boolean | number;
  authorFlair?: string;
  authorFlairBg?: string;
  authorFlairTextColor?: 'light' | 'dark' | '';
}

interface RTLinkInfo {
  id: string;
  title: string;
  subreddit: string;
  over18: boolean;
  spoiler: boolean;
}

interface RTSettingsBackupPayload {
  app: 'Reddit Tweaks';
  schema: 1;
  version: string;
  exportedAt: string;
  settings: RTSettings;
  muteRules?: Record<string, any>;
}

type RTSettingsBackupParseResult =
  | { ok: false; error: string }
  | { ok: true; settings: RTSettings; keyCount: number; muteRules?: Record<string, any> };

interface RTSearchNativeFacts {
  comment: boolean;
  type: any;
  title: string | null | undefined;
  body: string | null | undefined;
  author: string | undefined;
  subreddit: string | undefined;
  url: string | undefined;
  domain: string | undefined;
  flair: string | null | undefined;
  isSelf: boolean | undefined;
  nsfw: boolean | undefined;
  spoiler: boolean | undefined;
  created: string | undefined;
}

interface RTSearchRecord {
  title: any;
  body: any;
  author: any;
  subreddit: any;
  url: any;
  domain: any;
  flair: any;
  isSelf: any;
  nsfw: any;
  spoiler: any;
  type: any;
  created: any;
}

interface RTWeakElementMap<K extends object = Element, V = any> extends Iterable<[K, V]> {
  readonly size: number;
  has(key: K): boolean;
  get(key: K): V | undefined;
  set(key: K, value: V): this;
  delete(key: K): boolean;
  clear(): void;
  keys(): Generator<K, void, unknown>;
}

interface RTWeakElementSet<K extends object = Element> extends Iterable<K> {
  readonly size: number;
  has(key: K): boolean;
  add(value: K): this;
  delete(key: K): boolean;
  clear(): void;
  keys(): Generator<K, void, unknown>;
  values(): Generator<K, void, unknown>;
}

interface RTPostModel {
  surfaceOf(path?: string): RTSurface;
  surfaceOn(settings: Partial<RTSettings> | null | undefined, prefix: string, surface: string): any;
  WeakElementMap: { new <K extends object = Element, V = any>(): RTWeakElementMap<K, V> };
  WeakElementSet: { new <K extends object = Element>(values?: Iterable<K>): RTWeakElementSet<K> };
  readonly SETTINGS_SCHEMA: RTSettingsSchema;
  readonly SETTINGS_DEFAULTS: Readonly<RTSettings>;
  readonly BOOT_SETTING_KEYS: ReadonlySet<string>;
  readonly SETTINGS_CONFLICTS: readonly RTSettingsConflictRule[];
  readonly VIDEO_DEFAULTS: Readonly<RTVideoSettings>;
  readonly HISTORY_LIMITS: readonly RTHistoryLimit[];
  noticeStatus(text: unknown): 'deleted' | 'removed' | '';
  noticeParagraph(node: Element | null | undefined): Element | null;
  ownElements(node: Element | null | undefined, selector: string, skip?: string): Generator<Element, void, unknown>;
  domStatus(node: Element | null | undefined, paragraph?: Element | null): 'deleted' | 'removed' | '';
  signedOutReads(): boolean;
  avatarUrl(value: unknown): string;
  validateUsername(value: unknown): boolean;
  validateId(value: unknown): boolean;
  validateCommentId(value: unknown): boolean;
  mediaUrl(value: unknown): string;
  videoUrl(value: unknown, extension: string): string;
  normalizePost(raw: any, options?: { source?: 'reddit' | 'arctic-shift' }): RTNormalizedPost | null;
  normalizeComment(raw: any, options?: { source?: 'reddit' | 'arctic-shift' }): RTNormalizedComment | null;
  normalizeItem(
    raw: any,
    options?: { source?: 'reddit' | 'arctic-shift' }
  ): RTNormalizedPost | RTNormalizedComment | null;
  normalizeLinkInfo(raw: any): RTLinkInfo | null;
  mergePosts(
    livePosts: any[],
    archivePosts: any[],
    options?: {
      username?: string;
      visibleIds?: Iterable<string>;
      sort?: string;
      range?: string;
      now?: number;
    }
  ): Array<RTNormalizedPost | RTNormalizedComment>;
  normalizeSettings(raw?: Record<string, any> | null): RTSettings;
  resolveSettingsConflicts(raw?: Record<string, any> | null, rules?: readonly RTSettingsConflictRule[]): RTSettingsConflict[];
  effectiveSettings(raw?: Record<string, any> | null, rules?: readonly RTSettingsConflictRule[]): RTSettings;
  exportSettingsPayload(
    raw?: Record<string, any> | null,
    version?: string,
    options?: { muteRules?: Record<string, any> | null }
  ): RTSettingsBackupPayload;
  parseSettingsBackup(text: unknown): RTSettingsBackupParseResult;
  videoSettings(raw?: Record<string, any> | null): RTVideoSettings;
  cleanShareUrl(value: unknown, canonical?: string): any;
  stripTranslationParam(value: unknown): string;
  searchNativeFacts(native: Element): RTSearchNativeFacts;
  searchRecord(item?: any, native?: any): RTSearchRecord;
  filteredCommunity(url: URL): string;
}

// --- Global Scope Bindings ---

declare var RTRuntime: RTRuntime;
declare var RTCore: RTCore;
declare var RTBackground: RTBackground;
// Firefox exposes this on its content-script globals.
declare var cloneInto: ((value: unknown, target: object) => unknown) | undefined;
declare var RTEmbedHosts: {
  playerOrigin(url: string | null): string;
  allOrigins: string[];
  isExtra(origin: string): boolean;
} | undefined;
declare var RTVideoOverlay: {
  searchPlayer: string;
  searchTile: string;
  mark(doc: Document): HTMLElement;
  center<T extends HTMLElement>(element: T): T;
  button(doc: Document, isGif?: boolean): HTMLButtonElement;
  setKind(control: Element, isGif: boolean): void;
  loading(control: Element | null | undefined, active: boolean): void;
  show(control: HTMLElement, visible: boolean): void;
  styleNative(root: ShadowRoot | null | undefined): void;
  bindPlayer(player: Element | false | null | undefined): void;
  redditVideo(url: unknown): string;
  gifUrl(url: unknown): URL | null;
  isGif(node?: Element | null): boolean;
  playingTime(video?: HTMLVideoElement | null): number | null;
};
interface RTPostMediaSnapshot {
  kind: 'native' | 'youtube' | 'embed';
  played: boolean;
  time: number;
  paused: boolean;
  muted: boolean;
  wasPlaying?: boolean;
}
interface RTVideoControlInstance {
  snapshotPostMedia?(post: Element): RTPostMediaSnapshot | null;
  holdPostMedia?(post: Element, options?: { keepMenuOpen?: boolean }): RTPostMediaSnapshot | null;
  releasePostMediaHold?(post?: Element | null): void;
  restorePostMedia?(
    post?: Element | null,
    saved?: { kind?: string; time?: unknown; paused?: boolean; muted?: boolean; url?: string } | null
  ): boolean;
}
declare var RTVideoControl:
  | Readonly<{
      Videos: typeof import('../src/media/video/controller').Videos;
      readAutoplayDisabled: typeof import('../src/media/video/stores').readAutoplayDisabled;
    }>
  | undefined;
declare var RTVideoControlInstance: RTVideoControlInstance | null | undefined;
declare var __rtVideoControlTest: boolean | undefined;
declare var RTDownloadModel: {
  galleryCurrent?(post?: Element | null): { url: string; index: number } | null;
  mediaFor?(post?: Element | null): { items: { url: string }[] } | null;
  hasMediaSource?(post: Element, type: string): boolean;
} | undefined;
declare var RTRaffle: object | undefined;
declare var RTRedaction: {
  Redaction: new (options: {
    observe: boolean;
    read: typeof import('../src/posts/page-tool-request').bridgeRead;
  }) => { open(): unknown };
} | undefined;
declare var RTOpenRedaction: (() => boolean) | undefined;
declare var RTPostModel: RTPostModel;
// Reddit's MAIN-world anonymous transport (extension/public-browser.js): reads one same-origin HTML answer.
declare var RTPublicBrowser: Readonly<{
  read(url: string | URL, options?: { signal?: AbortSignal; refresh?: boolean }): Promise<string>;
  close(): void;
  hasSession(): boolean;
  isSupported(): boolean;
}>;
interface RTNativeIdentity {
  owner: string;
  username: string;
}
interface RTNativeRemovalModeration {
  category: string | null;
  removalReason: boolean;
  locked: boolean;
  subredditType: string;
  quarantined: boolean;
  authorBody: string;
  nativeRemoved: boolean;
  visibilityKnown: boolean;
  native: boolean;
}
type RTNativeRemovalItem = RTNormalizedPost & {
  kind: 'comment' | 'post';
  moderation: RTNativeRemovalModeration;
};
interface RTNativeRemovalListing {
  posts: RTNativeRemovalItem[];
  scanned: number;
  unreadable: number;
  after: string | null;
  hasMore: boolean;
  incomplete: boolean;
  source: string;
  transport: string;
}
interface RTNativePublicListingItem {
  fullname: string;
  created: number;
  subreddit: string;
}
interface RTNativePublicListing {
  items: RTNativePublicListingItem[];
  after: string | null;
  hasMore: boolean;
}
interface RTExpectedPublicItem {
  fullname: string;
  username: string;
  originalNotice?: string;
  expectsBody?: boolean;
}
interface RTNativePublicItemProof {
  fullname: string;
  status: string;
  verified: boolean;
  source: string;
  moderation?: string;
  why: string;
}
declare var RTNativeRemoval: Readonly<{
  identity(doc?: Document): RTNativeIdentity | null;
  item(card: Element | null, me: RTNativeIdentity | null): RTNativeRemovalItem | null;
  listing(
    doc: Document,
    me: RTNativeIdentity,
    source?: string,
    options?: { continuation?: boolean }
  ): RTNativeRemovalListing;
  ownerOK(value: string | null | undefined): value is string;
  publicItem(doc: Document, expected: RTExpectedPublicItem): RTNativePublicItemProof;
  publicListing(
    doc: Document,
    me: RTNativeIdentity,
    options?: { continuation?: boolean; source?: string }
  ): RTNativePublicListing;
}>;
declare var RTWorkerSettings: RTWorkerSettings;
declare var RTMuteModel: { normalizeStore?(raw: any): { rules: any[]; allowlistSubreddits: any[] } } | undefined;
type RTFeedFilterDate = { preset: string } | { from: string; to: string; preset?: undefined };
interface RTFeedFilterState {
  date: RTFeedFilterDate | null;
  types: string[];
  subreddits: string[];
  sort: string | null;
}
interface RTFeedMenuContext {
  row(label: string, icon?: Node | string | null): HTMLElement;
  activate(el: HTMLElement, fn: (event: Event) => void): void;
  glyph(name: string): Element | null;
}
interface RTFeedMenuOption {
  label: string;
  subtitle?: string;
  icon?: Node | string | false | null;
  checked?: boolean;
  onSelect?: (event: Event) => void;
  value?: string;
  tail?: string;
  slot?: boolean;
}
interface RTFeedPillChip {
  id: string;
  label: string;
  icon?: string;
  community?: string;
}
interface RTFeedPillOptions {
  make: (tag: string, name?: string, text?: string) => HTMLElement;
  glyph: (name: string) => Element | null;
  onRemove: () => void;
}
interface RTFeedTypeOptionsOptions {
  append: (el: HTMLElement) => void;
  onToggle: (type: string) => void;
  onClear: () => void;
  iconSize?: number;
  allIcon?: string | false;
  outline?: boolean;
}
interface RTFeedPagerPacer {
  page(): void;
  sync(): void;
  readonly left: number;
  destroy(): void;
}
interface RTFeedSheetRowOptions {
  label: string;
  subtitle?: string | Node;
  icon?: Node | null;
  avatar?: string | Node | null;
  selected?: boolean;
  chevron?: boolean;
  href?: string;
  onSelect?: ((event: Event) => unknown) | null;
  keepOpen?: boolean;
  toggle?: boolean;
  role?: string;
  confirm?: boolean;
  busy?: string;
  action?: {
    label: string;
    icon?: Node | null;
    onSelect: (event: Event) => unknown;
    confirm?: boolean;
    busy?: string;
  } | null;
}
interface RTFeedSheetChipItem {
  heading?: string;
  label?: string;
  selected?: boolean;
  icon?: Node | null;
  keepOpen?: boolean;
  onSelect?: (event: Event) => void;
}
interface RTFeedSheetUi {
  row(options: RTFeedSheetRowOptions): HTMLElement;
  chips(title: string, items: RTFeedSheetChipItem[]): HTMLElement;
  title(text: string): void;
  divider(): void;
  push(page: RTFeedSheetPage): void;
  pop(): void;
  refresh(focus?: string): void;
  close(): void;
  lend(node: Node, restore: () => void): void;
  panel(
    content: Node | ((wrap: HTMLElement, ui: RTFeedSheetUi) => void) | null,
    options?: { onLeave?: (() => void) | null; flush?: boolean; fill?: boolean }
  ): HTMLElement;
}
interface RTFeedSheetPage {
  title: string;
  build(body: HTMLElement, ui: RTFeedSheetUi): unknown;
}
interface RTFeedSheetHandle {
  close(): void;
  refresh(focus?: string): void;
  root: HTMLElement;
}
declare var RTFeedSheet:
  | Readonly<{
      open(options: {
        title: string;
        build: RTFeedSheetPage['build'];
        returnFocus?: Element | null;
        onClose?: (() => void) | null;
        modal?: boolean;
        className?: string;
      }): RTFeedSheetHandle;
      close(): void;
      postTypeRows(
        ui: RTFeedSheetUi,
        options: { selected: string[]; onClear: () => void; onToggle: (type: string) => void }
      ): void;
      isOpen(): boolean;
    }>
  | undefined;

declare var RTFeedFilters: RTFeedFiltersApi | undefined;

// Content-script globals that the live feed filters read.
declare var RTPageArrival: { note(force?: boolean): void; leaving(again?: () => void): boolean } | undefined;
interface RTUnapprovedState {
  subreddit?: string | null;
  available?: boolean;
  active?: boolean;
  pending?: boolean;
  source?: string | null;
  reason?: string;
}
declare var RTUnapprovedFilter:
  | {
      useMenu?(on?: boolean): void;
      setActive(on: boolean): Promise<boolean>;
      active(): boolean;
      availability(subreddit: string): Promise<RTUnapprovedState>;
      onChange(fn: (state: RTUnapprovedState) => void): () => void;
    }
  | undefined;
declare var RTLiveSubredditFilters: object | undefined;
declare var RTLiveSubredditFiltersDebug: object | undefined;

// Page-side bridge to the directory worker (src/chat/data-client.ts). The task is generic so callers can
// describe the reply they await without redeclaring the global.
interface RCSDirectoryTrafficRequest {
  id: string;
  action: 'traffic-acquire' | 'traffic-renew' | 'traffic-release' | 'traffic-cooldown';
}
interface RCSDirectoryReply {
  ok?: boolean;
  unsupported?: boolean;
}
interface RCSDataResponse {
  channel?: string;
  id?: string;
  progress?: unknown;
  historyMeta?: unknown;
  result?: unknown;
  error?: string;
}
interface RCSDataPending {
  resolve(value: unknown): void;
  reject(error: Error): void;
  onProgress?: (progress: unknown) => void;
  timeout: ReturnType<typeof setTimeout>;
  expire(): void;
}
interface RCSDataTask<T = unknown> {
  promise: Promise<T>;
  setDates(dates: unknown): void;
  retarget(plan: unknown): void;
  cancel(): void;
}
interface RCSDataApi {
  request<T = unknown>(
    method: string,
    parameters?: object,
    onProgress?: (progress: unknown) => void
  ): RCSDataTask<T>;
}
declare var RCSData: RCSDataApi | undefined;

// Matrix event cache used by the page bridge and the chat store (src/chat/history-store.ts).
interface RCSHistoryRelatesTo {
  rel_type?: string;
  event_id?: string;
}
interface RCSHistoryContent {
  body?: string;
  redacts?: string;
  'm.relates_to'?: RCSHistoryRelatesTo;
  'm.new_content'?: RCSHistoryContent;
  [key: string]: unknown;
}
interface RCSHistoryEvent {
  event_id: string;
  type: string;
  sender: string;
  origin_server_ts?: number;
  seq_id?: number;
  redacts?: string;
  content?: RCSHistoryContent;
  unsigned?: {
    redacted_because?: unknown;
    'm.relations'?: { 'm.thread'?: { count?: number } };
  };
}
interface RCSHistoryPerson {
  name?: string;
  self?: boolean;
  historical?: boolean;
  unavailable?: boolean;
  avatar?: string;
}
interface RCSHistoryMedia {
  attachmentType?: string;
  [key: string]: unknown;
}
interface RCSHistoryScope {
  cursor: string | null;
  done: boolean;
  verifiedIds: Set<string>;
  headVerified: boolean;
  coveredStart: number;
  dateOrderSafe: boolean;
}
interface RCSHistoryRoot {
  id: string;
  count: number;
}
interface RCSHistoryRoom {
  owner: string;
  roomId: string;
  events: Map<string, RCSHistoryEvent>;
  scopes: Map<string, RCSHistoryScope>;
  removed: Set<string>;
  edits: Map<string, Map<string, RCSHistoryEvent>>;
  roots: Map<string, RCSHistoryRoot>;
  threadParents: Map<string, Set<string>>;
  unfinishedThreads: number;
  threadReplies: Map<string, Set<string>>;
  dirtyThreads: Set<string>;
  loading: unknown;
  complete: boolean;
}
interface RCSHistoryMessage {
  id: string;
  text: string;
  author: string;
  authorSelf: boolean;
  authorHistorical: boolean;
  authorUnavailable: boolean;
  avatar: string;
  sender: string;
  timestamp: string;
  thread: boolean;
  roomId: string;
  attachmentType?: string;
  [key: string]: unknown;
}
interface RCSHistoryStoreApi {
  get(owner: string, roomId: string, create?: boolean): RCSHistoryRoom | undefined;
  trim(): void;
  scope(room: RCSHistoryRoom, parent?: string): RCSHistoryScope;
  finishScope(room: RCSHistoryRoom, parent: string): void;
  rememberThread(room: RCSHistoryRoom, parent: string, id: string, count: number): void;
  accept(room: RCSHistoryRoom, event: RCSHistoryEvent): string[];
  readiness(room: RCSHistoryRoom): boolean;
  project(
    room: RCSHistoryRoom,
    resolve: (sender: string) => RCSHistoryPerson,
    ids?: string[] | null,
    media?: (content: RCSHistoryContent, type: string) => RCSHistoryMedia
  ): RCSHistoryMessage[];
  clear(): void;
}
interface RCSHistoryStoreConstructor {
  new (limit?: number, onEvict?: (room: RCSHistoryRoom) => void): RCSHistoryStoreApi;
}

// Chat directory cache schema and its rendered view (src/chat/directory-model.ts).
type RCSAccountState = '' | 'deleted' | 'banned';
type RCSDirectoryMarkerKind = Exclude<RCSAccountState, ''> | 'unavailable';
interface RCSDirectoryIdentity {
  id: string;
  name: string;
  avatar: string;
  aliases: string[];
  historicalName: boolean;
  accountUnavailable: boolean;
  availabilityKnown: boolean;
  verifiedAt: number;
  observedAt: number;
  recoveryCheckedAt: number;
  recoveryStatus: string;
  profileRetryAt: number;
  pending: boolean;
  accountState: RCSAccountState;
  accountStateCheckedAt: number;
  provenance: string;
}
interface RCSDirectoryIdentitySource {
  id?: string;
  name?: unknown;
  avatar?: unknown;
  aliases?: unknown;
  historicalName?: unknown;
  accountUnavailable?: unknown;
  availabilityKnown?: unknown;
  verifiedAt?: unknown;
  observedAt?: unknown;
  recoveryCheckedAt?: unknown;
  recoveryStatus?: unknown;
  profileRetryAt?: unknown;
  pending?: unknown;
  accountState?: unknown;
  accountStateCheckedAt?: unknown;
  provenance?: unknown;
}
interface RCSDirectoryMarker {
  kind: RCSDirectoryMarkerKind;
  label: string;
  path: string;
  title: string;
  detail: string;
}
interface RCSDirectoryConversation {
  id: string;
  type: string;
  participantIds: string[];
  name: string;
  avatar: string;
  aliases: string[];
  timestamp: number;
  unreadCount?: unknown;
  membership: string;
  hidden: boolean;
  status: string;
  lastSeq: string;
  identityPending: boolean;
}
interface RCSDirectoryConversationSource {
  id?: string;
  type?: unknown;
  participantIds?: unknown;
  name?: unknown;
  avatar?: unknown;
  aliases?: unknown;
  timestamp?: unknown;
  unreadCount?: unknown;
  membership?: unknown;
  hidden?: unknown;
  status?: unknown;
  lastSeq?: unknown;
  identityPending?: unknown;
  identities?: unknown;
  historicalName?: unknown;
  accountUnavailable?: unknown;
  identityVerifiedAt?: unknown;
}
interface RCSDirectoryAccountState {
  state: RCSAccountState;
  checkedAt: number;
}
interface RCSDirectorySource {
  identities?: unknown;
  conversations?: unknown;
  records?: unknown;
  accountStates?: Record<string, { state?: unknown; checkedAt?: unknown }> | null;
  directoryComplete?: unknown;
  activityComplete?: unknown;
  directoryCursor?: unknown;
  activityCursor?: unknown;
  revision?: unknown;
  directoryVerifiedAt?: unknown;
  nativeRevision?: unknown;
  fetchedAt?: unknown;
}
interface RCSDirectoryView {
  schema: number;
  owner: string;
  conversations: RCSDirectoryConversation[];
  identities: Record<string, RCSDirectoryIdentity>;
  accountStates: Record<string, RCSDirectoryAccountState>;
  directoryComplete: boolean;
  activityComplete: boolean;
  directoryCursor: string | null;
  activityCursor: string | null;
  revision: string;
  directoryVerifiedAt: number;
  nativeRevision: string;
  fetchedAt: number;
}
interface RCSDirectoryRenderedRecord extends RCSDirectoryConversation {
  participants: string[];
  identities: RCSDirectoryIdentity[];
  historicalName: boolean;
  accountUnavailable: boolean;
  accountState: RCSAccountState;
}
interface RCSDirectoryRendered extends RCSDirectoryView {
  records: RCSDirectoryRenderedRecord[];
}
interface RCSDirectoryModelApi {
  identity(value: RCSDirectoryIdentitySource | null | undefined): RCSDirectoryIdentity | null;
  mergeIdentity(
    before: RCSDirectoryIdentity | null | undefined,
    after: RCSDirectoryIdentitySource | null | undefined
  ): RCSDirectoryIdentity | null | undefined;
  normalise(value: RCSDirectorySource, owner: string): RCSDirectoryView;
  view(entry: RCSDirectoryView | null | undefined): RCSDirectoryRendered | null;
  accountMarker?(state: unknown, historical?: boolean): RCSDirectoryMarker;
  accountState(value: unknown): RCSAccountState;
}
declare var RCSDirectoryModel: RCSDirectoryModelApi | undefined;

// CSS text built by the standalone style entries and read by the modules that adopt it.
declare var RCSUnifiedStyles: string;
declare var RCSUnifiedToolStyles: string;
declare var RCSLoadingStyles: string;
declare var RCSRefreshStyles: string;
declare var RCSMediaPreview: { styles?: string } | undefined;
declare var RTContentMuteStyles: string;
declare var RTSubredditArchiveStyles: string;
declare var RTDownloadMediaStyles: string;
declare var RTVisualSearchStyles: string;
declare var RTReverseSearchStyles: string;
interface DocumentEventMap {
  'rt-leaving-page': CustomEvent<{ href?: string }>;
}

// --- Minimal Node Builtin Ambient Declarations (for scripts/*.mjs) ---

declare var process: {
  argv: string[];
  env: Record<string, string | undefined>;
  exit(code?: number): never;
  cwd(): string;
};

declare var Buffer: {
  byteLength(string: string | Uint8Array, encoding?: string): number;
};

declare module 'node:fs' {
  export function existsSync(path: string): boolean;
  export function readFileSync(path: string, encoding: 'utf8' | 'utf-8'): string;
  export function readFileSync(path: string): Uint8Array;
  export function writeFileSync(path: string, data: string | Uint8Array, encoding?: 'utf8' | 'utf-8'): void;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): string | undefined;
  export function readdirSync(path: string, options?: { recursive: boolean }): string[];
  export function statSync(path: string): { isDirectory(): boolean; isFile(): boolean };
  const fs: {
    existsSync: typeof existsSync;
    readFileSync: typeof readFileSync;
    writeFileSync: typeof writeFileSync;
    mkdirSync: typeof mkdirSync;
    readdirSync: typeof readdirSync;
    statSync: typeof statSync;
  };
  export default fs;
}

declare module 'node:path' {
  export const sep: string;
  export function resolve(...paths: string[]): string;
  export function join(...paths: string[]): string;
  export function dirname(p: string): string;
  export function basename(p: string, ext?: string): string;
  export function relative(from: string, to: string): string;
  const path: {
    sep: typeof sep;
    resolve: typeof resolve;
    join: typeof join;
    dirname: typeof dirname;
    basename: typeof basename;
    relative: typeof relative;
  };
  export default path;
}

declare module 'node:child_process' {
  export function execFileSync(
    file: string,
    args?: readonly string[],
    options?: {
      cwd?: string;
      encoding?: 'utf8' | 'utf-8';
      maxBuffer?: number;
      stdio?: string | readonly (string | number | null | undefined)[];
    }
  ): string;
  const childProcess: {
    execFileSync: typeof execFileSync;
  };
  export default childProcess;
}

declare module 'node:vm' {
  export function createContext(contextObject?: Record<string, any>): Record<string, any>;
  export function runInNewContext(code: string, contextObject?: Record<string, any>, options?: any): any;
  export function runInContext(code: string, contextifiedObject: Record<string, any>, options?: any): any;
  const vm: {
    createContext: typeof createContext;
    runInNewContext: typeof runInNewContext;
    runInContext: typeof runInContext;
  };
  export default vm;
}

declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string;
  const url: {
    fileURLToPath: typeof fileURLToPath;
  };
  export default url;
}
