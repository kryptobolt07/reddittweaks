// Types shared by the discovery controller and its method groups (type-only: no runtime code).

import type { RemovalFields, RemovedListState } from './removal-types';

export type NativeIdentity = RTNativeIdentity;

export type Timer = ReturnType<typeof setTimeout>;

// An element the controller built or adopted, with the expando properties it keeps on cards and menu rows.
export interface CardNode extends HTMLElement {
  rtEnterTimer?: Timer | null;
  rtShown?: boolean;
}

export interface FeedNode extends HTMLElement {
  rtTopLoading?: HTMLElement;
}

export interface SearchEmptyNode extends HTMLElement {
  rtNativeEmptyReady?: boolean;
  rtNativeEmptyFailed?: boolean;
  rtNativeEmptyTask?: Promise<void> | null;
}

// One parsed address of a profile or post page (see discovery-route.ts). The members a kind does not have are
// declared `undefined` so a shared check such as `context?.view` reads on every kind without narrowing first.
export interface ProfileRoute {
  kind: 'profile';
  view: string;
  username: string;
  key: string;
  section?: boolean;
  list?: string;
  q?: string;
  type?: string;
  sort?: string;
  range?: string;
  id?: undefined;
}

export interface PostRoute {
  kind: 'post';
  id: string;
  key: string;
  view?: undefined;
  username?: undefined;
  section?: undefined;
  list?: undefined;
  q?: undefined;
  type?: undefined;
  sort?: undefined;
  range?: undefined;
}

export type DiscoveryRoute = ProfileRoute | PostRoute;

// The context an archive card is drawn in outside a profile (archive-card.ts).
export interface ArchiveContext {
  kind: 'archive';
  username: string;
  key?: undefined;
  view?: undefined;
  id?: undefined;
  section?: undefined;
  list?: undefined;
  q?: undefined;
  type?: undefined;
  sort?: undefined;
  range?: undefined;
}

export type Context = DiscoveryRoute | ArchiveContext;

// A normalized post or comment plus the fields discovery adds while it checks, renders and orders items.
export interface DiscoveryPost extends RTNormalizedPost, RemovalFields {
  viewedAt?: number;
  linkId?: string;
  parentId?: string;
  archivedMedia?: RTMediaItem[];
  rtThread?: boolean;
  rtViewType?: 'cardView' | 'compactView';
  edited?: boolean | number;
  authorFlair?: string;
  authorFlairBg?: string;
  authorFlairTextColor?: 'light' | 'dark' | '';
}

// Tells a running load whether its view is still the one on screen.
export type Current = () => boolean | undefined;

// An error from a source read; the archive adds a code, and some carry a time to retry at.
export interface SourceError extends Error {
  code?: string;
  retryAt?: number;
}

// One paged read of a profile: what to ask for (kind), its key in the per-source records and its stream.
export interface SourceStream {
  kind: string;
  key: string;
  stream?: string;
}

export interface LoadRedditOptions {
  more?: boolean;
  retry?: boolean;
  keys?: string[] | null;
  force?: boolean;
}

export interface ArchiveOptions {
  more?: boolean;
  only?: string[] | null;
}

// Builds an element: a known tag name gives its element type, any other string a plain HTMLElement.
export interface Make {
  <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K];
  (tag: string, cls?: string, text?: string): HTMLElement;
}

// A request to the page bridge or the worker (action plus the action's own parameters).
export interface RequestParameters {
  action: string;
  username?: string;
  owner?: string;
  kind?: string;
  ids?: string[];
  target?: string;
  navigationLease?: string;
  // Profile and list reads.
  list?: string;
  source?: string;
  mode?: string;
  view?: string;
  type?: string;
  sort?: string;
  range?: string;
  query?: string;
  stream?: string;
  refresh?: boolean;
  anonymous?: boolean;
  nativeOnly?: boolean;
  after?: string | null;
  before?: string | number | null;
  cursor?: string | number | null;
  force?: boolean;
  purpose?: string;
  // Other actions.
  postId?: string;
  fullname?: string;
  children?: string[];
}

// The answer to a RequestParameters call.
export interface ReadResponse {
  ok?: boolean;
  error?: string;
  code?: string;
  retryAt?: number;
  channel?: string;
  id?: string;
  settings?: RTSettings;
  posts?: DiscoveryPost[];
  items?: DiscoveryPost[];
  after?: string | null;
  before?: string | number | null;
  hasMore?: boolean;
  cursorStalled?: boolean;
  scanned?: number;
  normalized?: boolean;
  searchedBackTo?: number | string | null;
  serverFiltered?: boolean;
  mode?: string;
  transport?: string;
  via?: string;
  unsupported?: boolean;
  deferred?: boolean;
  retryAfterMs?: number;
  metadata?: { curated?: boolean; gated?: boolean };
  statuses?: StatusEvidence[];
  rendered?: boolean;
  username?: string;
  blocked?: boolean;
  reason?: string;
  profile?: ProfileMeta | null;
  proof?: RemovalProofReply;
  // The render-card reply.
  status?: string;
  fullname?: string;
  duplicate?: boolean;
}

// Reddit's current verdict on one archived item (the `status` action).
export interface StatusEvidence {
  fullname: string;
  status: string;
  over18?: boolean;
  spoiler?: boolean;
}

// A signed-out proof for one item of the Removed list (the removal-public action).
export interface RemovalProofReply {
  verified?: boolean;
  fullname?: string;
  status?: string;
  checkedAt?: number;
  source?: string;
  moderation?: string;
  why?: string;
}

// What a blocked profile's public page shows about its owner.
export interface ProfileMeta {
  displayName?: string;
  avatar?: string;
  bio?: string;
  postKarma?: number | null;
  commentKarma?: number | null;
  cakeDay?: string;
}

// A value that can travel in a runtime message.
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | JsonValue[]
  | { [key: string]: JsonValue };

// Shared controller types.
export type ArchiveRead = (parameters: RequestParameters) => Promise<ReadResponse>;
export type DatePickerHost = RCSDatePickerInstance;
// The time found inside a comment card, kept so the search inside it runs once.
export type EntryFacts = number;
export type FeedFilterState = RTFeedFilterState;
// A card kept where the reader sees it while the feed changes around it.
export interface FeedViewport {
  node: HTMLElement;
  top: number;
  scrollY: number;
}
// The Sort & filter menu's own rows (filter-menu.ts buildFilterMenu): the menu context, each filter's option rows and
// the Subreddit panel.
export interface FilterMenu {
  fx: RTFeedMenuContext;
  date: Map<string, HTMLElement>;
  types: Map<string, HTMLElement>;
  groups: { date?: FilterGroup; type?: FilterGroup; sub?: FilterGroup };
  sub: {
    panel: RTSubredditPanel;
    input: HTMLInputElement;
    list: HTMLElement;
    note: HTMLElement;
    fx: RTFeedMenuContext;
  } | null;
  old: HTMLElement | null;
  all: HTMLElement | null;
  typeList: RTTypeOptions | null;
  searchSort?: Map<string, HTMLElement>;
}

// A submenu entry row and the submenu it opens.
export interface FilterGroup {
  el: MenuRow;
  sub: SubmenuRow;
}

// A menu row with the expando properties the Sort & filter menu keeps on it.
export interface MenuRow extends HTMLElement {
  rtSubmenu?: SubmenuRow;
  rtLabel?: string;
  rtOnOpen?: () => void;
  rtGroup?: { anchor: Comment; group: NativeMenuGroup };
  rtSortHook?: () => void;
}

// One of Reddit's own menu sections (sort, view) moved into a submenu.
export interface NativeMenuGroup {
  header: HTMLElement | null;
  items: MenuRow[];
  headerHidden?: HTMLElement['hidden'];
  rtIconRestores?: (() => void)[];
}

export interface MenuGroup extends NativeMenuGroup {
  anchor: Comment;
  row: MenuRow;
  sub: SubmenuRow;
}
export interface InlineFilterButton extends HTMLButtonElement {
  rtText?: HTMLSpanElement;
  rtMenuRow?: MenuRow;
}
export interface DropdownHost extends HTMLElement {
  open?: boolean;
  close?(): void;
  rtPhoneSheetHook?: (event: Event) => void;
  rtSortHooked?: boolean;
}
export interface RemovedTabObserver extends MutationObserver {
  group?: HTMLElement;
  shadow?: ShadowRoot;
}
export interface FilterMenuBuilder {
  row: (label: string, icon: string | Node | null, tail?: string) => MenuRow;
  activate: (el: HTMLElement, fn: (event: Event) => void) => void;
  submenu: (key?: string) => SubmenuRow;
  entry: (
    label: string,
    icon: string | Node | null,
    sub: SubmenuRow,
    options?: { back?: boolean }
  ) => MenuRow;
  open: (target: SubmenuRow | null, focus?: HTMLElement | null) => void;
  content: HTMLElement;
  menu: HTMLElement;
  dropdown: HTMLElement;
}
export interface HeaderFilterCard {
  card: HTMLElement;
  anchor: HTMLElement;
  cleanup: () => void;
}
export interface InlineMenu {
  button: HTMLElement;
  panel: HTMLElement;
  scrim: HTMLElement | null;
  cleanup: () => void;
}
export type ListFiltersController = RTListFilterNativeList;
// One queued request for pooled archive removal lookups (own-list-load.ts).
export interface ArchiveLookupEntry {
  posts: DiscoveryPost[];
  context: ProfileRoute;
  me: NativeIdentity | null | undefined;
  resolve: (result: ArchiveLookupResult) => void;
}

export interface ArchiveLookupResult {
  archives: Map<string, DiscoveryPost>;
  failed: Set<string>;
}

export interface ArchivePool {
  queue: ArchiveLookupEntry[];
  timer: Timer | null;
}

// The state of an own list (Saved, History, Removed...) while it is read and searched.
export interface ListState extends RemovedListState {
  source?: string;
  postsScanned?: number;
  history?: Promise<void> | null;
  confirmedEnd?: string | null;
  revealed?: number;
  hiddenHistory?: number;
  viewedOpened?: Record<string, number>;
  nativeHistory?: Map<string, DiscoveryPost>;
  topLoaderSince?: number;
  archivePool?: ArchivePool;
}
export interface ListTab {
  feed: HTMLElement | null;
  path: string;
  user: string;
  since: number;
  to?: string;
}
export interface NativeBatch {
  active: number;
  queue: CardNode[];
  requests: Map<HTMLElement, AbortController>;
  overflow?: boolean;
  overflowCursor?: IterableIterator<CardNode> | null;
  overflowRescan?: boolean;
  scheduled?: boolean;
  blocked?: boolean;
  resumeAt?: number;
  serverRetryAt?: number;
}
export type NativeDecoration = boolean;
export interface NativeLoadingRoot {
  feed: HTMLElement;
  roots: (HTMLElement | ShadowRoot)[];
}
export type NativeRenderer = (post: DiscoveryPost, node: HTMLElement) => ReadResponse | Promise<ReadResponse>;
export interface OwnHeader {
  chip: HTMLElement;
  native: HTMLElement;
  host: HTMLElement;
  field: Element | null | undefined;
  form: HTMLElement | null | undefined;
  input: HTMLInputElement | HTMLTextAreaElement | null | undefined;
  list: string;
  placeholder: string;
  placeholders: [Element, string | null][];
  scope: string | null;
  nativeRemove?: Element;
  onNativeRemove?: () => void;
}
export type PagerPacer = RTFeedPagerPacer;
// Snapshot of one view's own fields, parked alongside its detached feed while the reader navigates away.
export interface ParkedViewState {
  parkedAt?: number;
  scrollY?: number;
  scrollAnchor?: FeedViewport | null;
  handoffScrollY?: number;
  handoffAnchor?: FeedViewport | null;
  context?: Context | null;
  host?: HTMLElement | null;
  feed?: FeedNode | null;
  archiveOnly?: boolean;
  blockedProfile?: boolean;
  archiveNotice?: HTMLElement | null;
  archiveShell?: HTMLElement | null;
  archiveMain?: HTMLElement | null;
  archiveEmpty?: HTMLElement;
  rtSearch?: string | null;
  sourcePending?: Set<string>;
  sourceRetries?: Map<string, SourceRetry>;
  listState?: ListState | null;
  loaded?: boolean;
  archiveLoaded?: boolean;
  nodes?: Map<string, CardNode>;
  verifyQueue?: DiscoveryPost[];
  verifyQueued?: Set<string>;
  verifyInFlight?: DiscoveryPost[] | null;
  controllers?: Set<AbortController>;
}
export type ParsedQuery = RCSParsedQuery;
// Reddit's current verdict on an item, as the render-card reply gave it.
export type PostStatus = 'available' | 'deleted' | 'removed';
export interface ProfileArrival {
  href: string;
  show: Timer | 0;
  retry: Timer | 0;
  loader: HTMLElement | null;
}
export interface ProfileBatch {
  generation: number;
  nodes: CardNode[];
  posts: DiscoveryPost[];
  enriching: boolean;
}
export interface ProfileClickScroll {
  key: string;
  y: number;
  anchor: FeedViewport | null;
  at: number;
}
export interface ProfileHandoff {
  key: string;
  sourceKey: string;
  main: HTMLElement;
  activity?: HTMLElement;
  fromTab?: string;
  archiveParent?: ParentNode | null;
  scrollY: number;
  rect?: { left: number; width: number; top: number };
  stage?: HTMLElement;
  incoming?: HTMLElement;
  anchor?: FeedViewport | null;
  pendingTab?: HTMLElement | null;
  timer?: Timer;
}
export interface RecoveredBody {
  original: ChildNode[];
  recovered: Element;
  created?: boolean;
}
export type RecoveredTitle = ChildNode[];
export type RedditRead = (parameters: RequestParameters, signal?: AbortSignal) => Promise<ReadResponse>;
export interface ReplyAuthor {
  author: string;
  linkId: string;
}
export interface ReplyContext {
  parentId: string;
  linkId: string;
}
export type ReplyPatch = ChildNode[];
export type RouteEvent = Partial<RTRouteDetail> & { type?: string };
export interface SearchSplit {
  server: RCSParsedQuery;
  residual: boolean;
}
export type SectionFilters = RTListFilterControls;
export type SettingsRead = () => Promise<Record<string, RTSettings | null | undefined>>;
export interface SourceFrontier {
  more?: boolean;
  floor: number;
}
export interface SourceRetry {
  attempts: number;
  at: number;
  note: string;
  provider: 'reddit' | 'archive' | undefined;
  visible: boolean;
  timer?: Timer | null;
}
// An rpl-menu submenu of the Sort & filter menu.
export interface SubmenuRow extends HTMLElement {
  rtBack?: () => void;
}
export interface SubredditAggregate {
  key: string;
  state: string;
  buckets: { key: string; count?: number | string }[];
}
export type SubredditBucket = RTSubredditCount;
export interface TabState {
  href: string | null;
  selected: boolean;
  current: string | null;
  click: (event: MouseEvent) => void;
}
export interface ViewedHistoryMessage {
  action: string;
  owner?: string;
  username?: string;
  items?: DiscoveryPost[];
  params?: string;
  before?: string | null;
  nativeIds?: string[];
}

// One row of the History this device recorded (the worker's viewed-history store).
export interface ViewedRow {
  id: string;
  fullname: string;
  title: string;
  subreddit: string;
  author: string;
  created: number;
  permalink: string;
  over18?: boolean;
  spoiler?: boolean;
  score?: number;
  comments?: number;
  thumbnail?: string;
  postType?: RTPostType;
  seeded?: boolean;
  viewedAt?: number;
}

export interface ViewedHistoryResponse {
  ok?: boolean;
  error?: string;
  items?: ViewedRow[];
  next?: string | null;
  opened?: Record<string, number>;
}

export type ViewedHistoryRequest = (message: ViewedHistoryMessage) => Promise<ViewedHistoryResponse>;
export interface WorkerSettingsMessage {
  scope?: string;
  action?: string;
  settings?: Partial<RTSettings> | null;
}
export type FeedPredicate = (item: RTFeedFilterItem) => boolean;

// What the mounted profile hangs on (feed-scan.ts mountIdentity).
export interface MountIdentity {
  main: HTMLElement | null;
  feed: HTMLElement | null;
  dropdown: HTMLElement | null;
  tabs: HTMLElement | null;
}

export type {
  BlockedProbe,
  BlockedProbeInFlight,
  BlockedProfileMeta,
  RemovalCacheRequest,
  RemovalChecker,
  RemovalFields,
  RemovedListState,
  ResumeMenu,
  SearchPark,
  SelectedTabState,
  TabPages
} from './removal-types';

// One card of Reddit's own feed (native-order.ts nativeEntries).
export interface NativeEntry {
  node: HTMLElement;
  top: HTMLElement;
  fullname: string;
  timestamp: number;
  score: number;
  pinned: boolean;
}
