/* Type-only shapes shared by the page bridge modules (Reddit's MAIN world elements, held media, records). */

// --- Geometry ---

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

// --- Reddit's custom elements (members the bridge reads or patches) ---

export interface MediaController {
  beginDomReparent(): void;
  endDomReparent(): void;
  shouldPreserveMedia?(): boolean;
}

export interface RedditPlayer extends HTMLElement {
  mediaFbpController?: MediaController;
  mediaActionsController?: object;
  mediaVisibilityController?: { isVideoInView?(): boolean };
  mediaSyncController?: { _suppressVolumeSync?: boolean; muteForAutoplayRetry?(): void };
  volumeController?: { setVolume?(level: number): void };
  forceMuted?: boolean;
  playOutOfViewport?: boolean;
  pause?: (reason?: string, ...rest: unknown[]) => unknown;
  play?: () => unknown;
  load?: (mode: string) => Promise<unknown> | undefined;
}

export interface YTStateChange {
  data?: number;
}

export interface YTPlayer {
  getIframe(): HTMLIFrameElement | null;
  addEventListener(name: string, listener: (change: YTStateChange) => void): void;
  getPlayerState(): number;
  getCurrentTime(): number;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  pauseVideo(): void;
  playVideo(): void;
  mute(): void;
  unMute(): void;
  isMuted(): boolean;
  getVolume(): number;
  setVolume(volume: number): void;
}

export interface LiteYouTube extends HTMLElement {
  activate(): Promise<unknown> | void;
  getYTPlayer?(): Promise<YTPlayer | null | undefined>;
  playerPromise?: Promise<YTPlayer | null | undefined>;
}

export interface RedditEmbed extends HTMLElement {
  liteYoutubeElement?: LiteYouTube;
  hasActivatedYouTubePlayer?: boolean;
  pausePlayback?: (...args: unknown[]) => unknown;
  pauseYouTubePlayback?(): void;
  setupLoadObserver?: (...args: unknown[]) => unknown;
  loadObserver?: IntersectionObserver;
  loadObserverIntersectionCallback?: IntersectionObserverCallback;
  __rtSetupWrapped?: boolean;
  __rtPauseWrapped?: boolean;
}

export interface RedditPartial extends HTMLElement {
  isLoading?: boolean;
  loadContent?: () => unknown;
}

// --- YouTube and held-media records ---

export interface YTLevel {
  at?: number;
  asked?: { volume?: number; muted?: boolean };
  seen?: { volume?: number; muted?: boolean };
}

export interface RestoringYouTube {
  time: number;
  paused: boolean;
  muted: boolean;
  until: number;
}

export interface PendingYouTube {
  lite: LiteYouTube;
  promise: Promise<YTPlayer | null | undefined>;
}

export interface HeldMuted {
  level: number;
  onVolume: (event: Event) => void;
}

interface HeldBase {
  id: string;
  stage: HTMLElement;
  rect: Box;
  // Where the stage sits relative to the box left in the card (its anchor), measured once at hold.
  offset: { left: number; top: number };
  corner: number;
  scrollY: number;
  pinned: boolean;
  concealed: boolean;
  restorePause: () => void;
}

export interface HeldVideo extends HeldBase {
  player: RedditPlayer;
  slot: HTMLElement;
  controller: MediaController;
  lite?: undefined;
  vimeo?: undefined;
  embed?: undefined;
}

export interface HeldEmbed extends HeldBase {
  embed: RedditEmbed;
  lite: LiteYouTube | null;
  vimeo: HTMLElement | null;
  ifr: HTMLIFrameElement;
  player: YTPlayer | null;
  slot: HTMLElement | null;
  style: string | null;
  liteStyle: string | null;
  vimeoStyle: string | null;
  home: ParentNode | null;
  next: ChildNode | null;
}

export interface MiniMedia {
  node: RedditEmbed | RedditPlayer;
  player?: RedditPlayer;
  ifr?: HTMLIFrameElement;
  slot?: HTMLElement;
  dock: HTMLElement;
  controller?: MediaController;
  restorePause?: () => void;
  style: string | null;
  lite?: LiteYouTube | null;
  vimeo?: HTMLElement | null;
  liteStyle?: string | null;
  vimeoStyle?: string | null;
  home?: ParentNode | null;
  next?: ChildNode | null;
}

// --- Feed virtualization (Reddit's shreddit-feed controller) ---

export interface FeedEntry {
  node: HTMLElement;
  placeholder: HTMLElement;
  height: number;
}

export interface FeedVirtualization {
  host: RedditFeed;
  topStack: FeedEntry[];
  topPadding: number;
  _virtualizeTop?: (distance: number) => unknown;
}

export interface RedditFeed extends HTMLElement {
  virtualization?: FeedVirtualization;
}

export interface FeedRow {
  child: HTMLElement;
  top: number;
  bottom: number;
  height: number;
  placeholder: boolean;
}

// --- Page requests (rt-post-request payloads and the answers sent back) ---

export interface BridgeLoader {
  src: string;
  cursor: string;
}

// One payload shape for every action: each action's fields are present when its reader runs (the content script
// builds the payload, and the readers validate what they use).
export interface PostRequest {
  action: string;
  channel: string;
  id: string;
  kind?: string | null;
  username: string;
  after?: string | null;
  ids: string[];
  target: string;
  postId: string;
  source: string;
  query?: string;
  list: string;
  subreddit: string;
  refresh?: boolean;
  cursor?: string | null;
  anchor?: string | null;
  text: string;
  sort: string;
  name: string;
  fullname: string;
  owner?: string | null;
  mode?: string | null;
  loader?: BridgeLoader | null;
  userId: string;
  step: string;
  navigationLease?: string;
  anonymous?: boolean;
  userIds?: string[];
  type?: string | null;
  stream?: string | null;
  range?: string;
  moreUrl?: string | null;
  view?: string;
  topLevelOnly?: boolean;
  tab?: string;
  t?: string;
  post?: boolean;
  nativeOnly?: boolean;
  // Never sent: item reads refuse a payload that names a transport.
  url?: unknown;
  origin?: unknown;
  method?: unknown;
  headers?: unknown;
}

export interface PageRoute {
  username?: string;
  id?: string;
}

// The answer of a native card fragment read (a text, a deferral, or a missing card).
export interface NativeFragment {
  text?: string;
  url?: URL;
  deferred?: boolean;
  reason?: string;
  retryAfterMs?: number;
  missing?: boolean;
}

export interface NativeCardRead {
  path: string;
  pending: boolean;
  size: number;
  expires: number;
  controller: AbortController;
  consumers: number;
  promise: Promise<NativeFragment>;
}

export interface BlockedRead {
  controller: AbortController;
  consumers: number;
  timer: number;
  settled: boolean;
  promise?: Promise<string>;
}

// Shreddit card markup read into the raw post shape RTPostModel.normalizePost reads.
export interface NativeRawPost {
  id: string;
  author: string | null;
  title: string;
  selftext: string;
  subreddit: string;
  created_utc: number;
  permalink: string | null;
  url: string | null;
  thumbnail: string;
  postType: string | null | undefined;
  is_self: boolean;
  over_18: boolean;
  spoiler: boolean;
  score: number;
  num_comments: number;
  link_flair_text: string | null | undefined;
  status?: string;
}

export interface ListingOptions {
  sort?: string;
  range?: string;
  stream?: string;
  q?: string;
  search?: boolean;
}

// --- Own removal reads ---

export type RemovalProof = ReturnType<typeof RTNativeRemoval.publicItem> & { checkedAt?: number };

export type RemovalPost = NonNullable<ReturnType<typeof RTNativeRemoval.item>>;

export interface RemovalItem {
  fullname: string;
  username: string;
  owner: string;
  kind: 'comment' | 'post';
  expectsBody: boolean;
  originalNotice: string;
  restricted: boolean;
  revision: string;
}

export interface RemovalProofEntry {
  proof: RemovalProof;
  revision: string;
  expires: number;
}

export type NativeIdentity = RTNativeIdentity;

// --- Cards and statuses ---

export interface NativeStatus {
  fullname: string;
  status: string;
  author: string;
  over18: boolean;
  spoiler: boolean;
}

export interface CommunitySuggestion {
  key: string;
  count: number;
  icon?: string;
}

export interface CommunitySuggestionResult {
  username: string;
  entries: CommunitySuggestion[];
  source: string;
}

export interface FaceplatePartial extends HTMLElement {
  loading: string;
  src: string;
  renderMode: string;
  _renderContent(text: string): void;
}

export interface NativeRawComment {
  id: string;
  author: string;
  body: string;
  link_id: string;
  parent_id: string;
  subreddit: string;
  created_utc: number;
  score: number;
  permalink: string;
  link_title: string;
}

export interface ModStatus {
  moderator: boolean;
  signedIn: boolean;
  subreddit: string;
  verifiedGql?: boolean;
  expires?: number;
}

export interface ModQueueCursor {
  key: string;
  page: number;
}

export interface RedactItem {
  fullname: string;
  kind: string;
  subreddit: string;
  created: number;
  score: number;
  body: string;
  title: string;
  isSelf: boolean;
  permalink: string;
  deleted: boolean;
  pinned: boolean;
}

// --- Search controls and profile search headers ---

export interface SearchHeader extends HTMLElement {
  handleBlur?(): void;
  isSearchScopeEnabled?: boolean;
}

export interface CachedRead {
  app: Element | null;
  expires: number;
}

export interface EmptySearchRead extends CachedRead {
  html: string;
}

export interface ControlRead extends CachedRead {
  promise: Promise<string>;
}

export interface ScopedHeader {
  scope: string | null;
  enabled: boolean | undefined;
}

export interface DialogElement extends Element {
  open?: boolean;
  hide?(): Promise<unknown> | undefined;
  close?(): void;
}

export interface BridgeError extends Error {
  unsupported?: boolean;
  status?: number;
}

export interface AvatarReadEntry {
  url: string;
  expires: number;
}

export interface SignedOutCardEntry {
  text: string;
  expires: number;
}

export interface ThreadMediaItem {
  kind: string;
  url: string;
  poster?: string;
}

export interface NativeModuleSpec {
  chunks: string[];
  prefix: string;
}

export interface ArchiveCommentElement extends HTMLElement {
  updateChildren?(): void;
}

export interface HoverProfile {
  username: string;
  displayName: string;
  avatar: string;
  postKarma: number | null;
  commentKarma: number | null;
  cakeDay: string;
}

export type BlockedHoverResult =
  | { blocked: false; reason: string }
  | { blocked: true; reason?: undefined; profile: HoverProfile; userId?: string; created?: number };

export interface RaffleRawEntry {
  id?: string;
  author?: unknown;
  created_utc?: unknown;
  parent_id?: unknown;
  body?: unknown;
  permalink?: unknown;
  removed_by_category?: unknown;
}

export interface RaffleEntry {
  id: string;
  author: string;
  created_utc: number;
  parent_id: string;
  body: string;
  permalink: string;
  avatar: string;
  score: number;
  removed_by_category: string | null;
}

export interface RaffleTreeRequest {
  postId: string;
  subreddit: string;
  loader?: BridgeLoader | null;
  url?: unknown;
  origin?: unknown;
  method?: unknown;
  headers?: unknown;
}

export interface MatrixChatClient {
  createRoom(options: Record<string, unknown>): Promise<{ room_id?: string } | null | undefined>;
  sendTextMessage(roomId: string, threadId: string | null, text: string, txnId?: string): Promise<unknown>;
  getUserId?(): string;
  getSyncState?(): string;
  getRoom(roomId: string): unknown;
  getRoomList?(
    options: Record<string, unknown>
  ): Promise<{ rooms?: Array<{ room_id?: string }> } | null | undefined>;
  invite(roomId: string, target: string): Promise<unknown>;
  makeTxnId?(): string;
  on?(event: string, listener: () => void): void;
  off?(event: string, listener: () => void): void;
}

export interface MatrixClientElement extends Element {
  client?: MatrixChatClient;
}

export interface MatrixChatError {
  data?: {
    errcode?: string;
    error?: string;
    'com.reddit.existing_room_id'?: string;
  };
  errcode?: string;
  message?: string;
  httpStatus?: number;
}
