// Type-only shapes for the Visual Search controller, its page globals and its data. No runtime code.
import type { MasonryItem } from '../masonry-grid';

export type VisualStatus =
  | 'idle'
  | 'hashing'
  | 'uploading'
  | 'embedding'
  | 'fetching'
  | 'ready'
  | 'empty'
  | 'error'
  | 'permission-required'
  | 'not-indexed';

export interface VisualFilters {
  nsfw?: boolean;
  mediaType?: string;
  time?: string;
}

export interface VisualSpec {
  kind: string;
  target: string;
  slug?: string;
  filters: VisualFilters;
}

export interface VisualScope {
  surface: string;
  name?: string;
  username?: string;
  global?: boolean;
  path: string;
}

export interface PostSeedRef {
  subreddit: string;
  postId: string;
  part?: string;
}

// A post's picture as the page remembers it for a search that starts from it.
export interface PostSeed extends PostSeedRef {
  title?: string;
  fallbackImageUrl?: string;
  autoUpload?: boolean;
}

export interface ParsedVisualUrl {
  active: boolean;
  scope: VisualScope;
  q: string;
  queryInfo: { text: string; slug: string; stripped: string[] };
  kind: string;
  target: string;
  viewId: string;
  uploadUuid: string;
  uploadHash: string;
  postSeed: PostSeedRef | null;
  vscope: string;
  popular: boolean;
  filters: VisualFilters;
  spec: VisualSpec | null;
}

export interface VisualUrlUpdates {
  basePath?: string;
  q?: string;
  cleanNav?: boolean;
  filters?: VisualFilters;
  viewId?: string;
  uploadUuid?: string;
  uploadHash?: string;
  postSeed?: PostSeedRef | null;
  popular?: boolean;
  vscope?: string;
}

// One result tile: a Visual search result, or a tile of Reddit's own Media tab (native).
export interface VisualItem extends MasonryItem {
  postId?: string;
  viewId?: string;
  downloadUrl?: string;
  native?: boolean;
  tile?: Element | null;
  sources?: string[];
  posterVideo?: HTMLElement | null;
  fallbackImageUrl?: string;
}

export interface VisualState {
  status: VisualStatus;
  items: VisualItem[];
  related: Array<{ label: string }>;
  error: string;
  code: string;
  retryAt: number;
  skippedCount: number;
  page: number;
  hasMore: boolean;
  nextPage: number;
  loadingMore: boolean;
  loadMoreError: string;
  seenUuids: Set<string>;
  subIconNodes: Map<string, HTMLElement>;
  masonryEl: HTMLElement | null;
  masonryCols: HTMLElement[];
  colHeights: number[];
  footEl: HTMLElement | null;
  pollAttempt: number;
  uploadStatusText: string;
  uploadPreviewUrl: string;
  postSeed: PostSeed | null;
  indexedViewId: string;
  parsed: ParsedVisualUrl;
  pollHash?: string;
  pollFilters?: VisualFilters;
}

export interface Park {
  host: HTMLElement | null;
  urlKey: string;
  state: VisualState;
  scrollY: number;
  clickedUuid: string;
  clickedOffset: number;
  parkedAt: number;
  settingsRev: number;
}

export interface Outgoing {
  main: HTMLElement;
  host: HTMLElement;
  timer: ReturnType<typeof setTimeout>;
}

// The saved position of the video a search started from.
export interface SavedPlayer {
  url: string;
  postId: string;
  kind: string;
  time: number;
  wasPlaying: boolean;
  paused: boolean;
  muted: boolean;
  at: number;
}

// A read of a post's video, embed or YouTube player at one moment.
export interface PlaybackSnapshot {
  kind?: string;
  played?: boolean;
  time?: number;
  paused?: boolean;
  muted?: boolean;
  wasPlaying?: boolean;
}

export interface RestoreState {
  savedAt: number;
  postId: string;
  url: string;
  running: boolean;
  tryNow: () => void;
  releasePrepared: () => void;
}

export interface HoldState {
  media: HTMLElement;
  x: number;
  y: number;
  engaged: boolean;
  wasPlaying: boolean;
  preloading: boolean;
  ringTimer: ReturnType<typeof setTimeout> | 0;
  timer: ReturnType<typeof setTimeout> | 0;
}

// A clip player frame (visual-player.html) and what it last said.
export interface PlayerMessage {
  rt?: string;
  id?: string;
  type?: string;
  time?: number;
  paused?: boolean;
  muted?: boolean;
  rendered?: boolean;
  direction?: string;
}

export interface PlayerEntry {
  id: string;
  frame: HTMLIFrameElement;
  mode: string;
  time: number | null;
  origin: string;
  hello: boolean;
  onMessage: ((msg: PlayerMessage) => void) | null;
  helloTimer?: ReturnType<typeof setTimeout>;
  paused?: boolean;
  muted?: boolean;
}

export interface PlayerFrameOptions {
  mode?: string;
  time?: number | null;
  sound?: boolean;
  deferred?: boolean;
  preload?: boolean;
  gif?: boolean;
  onMessage?: ((msg: PlayerMessage) => void) | null;
}

export interface PreviewEntry {
  media: HTMLElement;
  videoUrl: string | undefined;
  video: HTMLVideoElement | null;
  player: PlayerEntry | null;
  manual: boolean;
  preload: boolean;
  playCommanded: boolean;
  timer: ReturnType<typeof setTimeout> | 0;
  overlay: HTMLElement | null;
  mouse?: boolean;
  activate?: () => void;
  retry?: () => void;
  cancelActivation?: (() => void) | null;
}

export interface LightboxState {
  dialog: HTMLDialogElement;
  returnFocus: HTMLElement | null;
  player: PlayerEntry | null;
  onKey: ((event: KeyboardEvent) => void) | null;
  route: string;
  video?: HTMLVideoElement | null;
  nativeTile?: () => Element | null | undefined;
  refreshNative?: () => void;
}

export interface VideoBlob {
  url: string;
  bytes: number;
}

export interface NativeClip {
  sources: string[];
  isGif: boolean;
}

export interface NativeLookup {
  expires: number;
  promise: Promise<NativeClip | null>;
}

export interface UploadPopover {
  anchor: HTMLElement | undefined;
  panel: HTMLElement;
  showErr: (text: string) => void;
}

export interface OpenDropdown {
  trigger: HTMLElement;
  menu: HTMLElement;
  key: string;
}

// The worker's answers to Visual search requests. Each action fills in the fields it documents.
export interface VisualResponse {
  ok?: boolean;
  error?: string;
  code?: string;
  retryAt?: number;
  items?: VisualItem[];
  skippedCount?: number;
  page?: number;
  hasMore?: boolean;
  nextPage?: number;
  indexed?: boolean;
  viewId?: string;
  uuid?: string;
  hash?: string;
  hasEmbedding?: boolean;
  base64?: string;
  mimeType?: string;
  url?: string;
}

export interface VisualRequest {
  action: string;
  [key: string]: unknown;
}

export type VisualSend = (message: VisualRequest) => Promise<VisualResponse>;

export type ReadSettings = () => Promise<RTSettings | null>;

export interface PreparedImage {
  dataBase64: string;
  mimeType: string;
  previewUrl: string;
  thumbDataUrl: string;
  width: number;
  height: number;
}

export interface PostMedia {
  postId: string;
  subreddit: string;
  title: string;
  fallbackImageUrl: string;
  embed: boolean;
  part?: string;
  autoUpload?: boolean;
}

export interface PlaybackFrame {
  url: string;
  time: number;
  paused?: boolean;
  muted?: boolean;
}

// Page globals this area reads (set by the extension's other content scripts).
export interface VisualSearchModelApi {
  MAX_PAGE: number;
  MAX_PAGE_ITEMS: number;
  buildVisualUrl(baseUrl: string | URL, updates?: VisualUrlUpdates): URL;
  parseVisualUrl(urlLike?: string | URL): ParsedVisualUrl | null;
  stripVisualParams(urlLike: string | URL): URL;
  searchScopeFromUrl(urlLike?: string | URL): VisualScope | null;
  cacheKey(spec: VisualSpec): string;
  normalizeFilters(raw: VisualFilters | null | undefined): VisualFilters;
  setNsfwDefault?(value: boolean): void;
}

export interface FeedSheetRowOptions {
  label: string;
  subtitle?: string;
  icon?: Node | null;
  selected?: boolean;
  keepOpen?: boolean;
  onSelect?: () => unknown;
}

export interface FeedSheetUi {
  row(options: FeedSheetRowOptions): void;
}

export interface FeedSheetApi {
  open(options: {
    title: string;
    build: (body: HTMLElement, ui: FeedSheetUi) => void;
    returnFocus?: HTMLElement | null;
  }): unknown;
  close(): void;
  postTypeRows(
    ui: FeedSheetUi,
    options: { selected: string[]; onClear: () => void; onToggle: (type: string) => void }
  ): void;
}

export interface PostMenuDomApi {
  inline: string;
  holds(menu: Element, selector: string): boolean;
  glyph(name: string): Element | null;
  isMenuMutation(record: MutationRecord): boolean;
  onlyMenuChanges(records: MutationRecord[]): boolean;
  retainAction(portal: Element | null, selector: string): void;
  reconcile(slot: Element): void;
  closeSubmenu(immediate: boolean): void;
}

export interface CommunityIconsApi {
  color(sub: string | undefined): string | undefined;
  peek(sub: string | undefined): string | null | undefined;
  get(sub: string | undefined): Promise<string | null>;
  prime(sub: string | undefined, url: string): void;
}

export interface ReverseProvider {
  key: string;
  name: string;
  note?: string;
  setting: keyof RTSettings;
  on: boolean;
}

export interface ReverseSitesApi {
  PROVIDERS: ReverseProvider[];
  publicImage(url: string): string;
}

// Reddit Tweaks' own video control, when it is loaded.
export interface VideoControlApi {
  snapshotPostMedia?(post: Element): PlaybackSnapshot | null | undefined;
  holdPostMedia?(post: Element, options: { keepMenuOpen: boolean }): PlaybackSnapshot | null | undefined;
  releasePostMediaHold?(post: Element): void;
  restorePostMedia?(post: Element, saved: SavedPlayer): boolean;
}

export interface VisualLensApi {
  pending: HTMLElement | null;
  set(enabled: boolean): void;
}

export interface ReverseSearchApi {
  active(): boolean;
  onLens(): boolean;
  open(post: Element, anchor: HTMLElement, options: { visual: boolean }): boolean;
}

declare global {
  var RTVisualSearchModel: VisualSearchModelApi | undefined;
  var RTFeedSheet: FeedSheetApi | undefined;
  var RTPostMenuDOM: PostMenuDomApi | undefined;
  var RTCommunityIcons: CommunityIconsApi | undefined;
  var RTReverseSites: ReverseSitesApi | undefined;
  var RTSearchIcons: Record<string, string> | undefined;
  var RTVisualSearchStyles: string | undefined;
  var RTVisualLens: VisualLensApi | undefined;
  var RTReverseSearch: ReverseSearchApi | undefined;
  var RTVisualSearch: object | undefined;
  var RTVisualSearchInstance: object | undefined;
  var __rtVisualSearchTest: boolean | undefined;
  var RTVideoControlInstance: VideoControlApi | null | undefined;
}

export interface NativeTabBackup {
  className: string;
  ariaCurrent: string | null;
  tabIndex: number;
  selected: boolean;
  style: string | null;
}

// A settings-changed broadcast from the worker.
export interface SettingsMessage {
  scope?: string;
  action?: string;
  settings?: RTSettings;
}

// A route change: popstate, Reddit's route event or the Navigation API's currententrychange.
export type RouteEvent = Event & { navigationType?: string };

// What the code reads from a caught error or a rejected promise.
export interface ErrorLike {
  message?: string;
  code?: string;
  name?: string;
}

export interface OpenResultOptions {
  time?: number | null;
  source?: string;
  muted?: boolean;
}

export interface ContinueDetail {
  id: string;
  time: number | null | undefined;
  source: string;
  muted: boolean;
  gif?: boolean;
}
