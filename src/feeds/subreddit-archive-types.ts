export type CommunityKind = 'banned' | 'private' | '';
export type SearchTab = 'posts' | 'comments' | 'media';
export type SortMode = 'new' | 'old' | 'top' | 'comments';
export type FeedView = 'compactView' | 'cardView';
export type NsfwFilter = '' | 'only' | 'hide';
export type ArchiveTimer = ReturnType<typeof setTimeout>;
export interface ThreadRoute {
  name: string;
  postId: string;
  focusId: string;
}
export interface SearchRoute {
  name: string;
  q: string;
  type: SearchTab;
  sort: SortMode | 'relevance' | 'hot';
  t: 'hour' | 'day' | 'week' | 'month' | 'year' | 'all';
}

export interface ArchivePreferences {
  enabled?: boolean;
  automatic?: boolean;
}

export interface CommunityMeta {
  icon?: string;
  title?: string;
  description?: string;
  created?: number;
  subscribers?: number;
  banner?: string;
  mobileBanner?: string;
  bannerColor?: string;
  primaryColor?: string;
}

export interface ArchiveResponse {
  ok?: boolean;
  error?: string;
  code?: string;
  retryAt?: number;
  posts?: unknown[];
  cursor?: string | null;
  cursorStalled?: boolean;
  hasMore?: boolean;
}

export interface ArchiveError {
  message: string;
  code?: string;
  retryAt?: number;
}

export interface ArchiveRedditResult {
  title?: string;
  live?: boolean;
  url?: string;
  html?: string;
  rendered?: boolean;
  deferred?: boolean;
  avatar?: string;
  retryAfterMs?: number;
}

type ArchiveRequest = { action: string } & Record<string, unknown>;
export type ArchiveRead = (message: ArchiveRequest) => Promise<ArchiveResponse>;
export type ArchiveRedditRead = (
  message: ArchiveRequest,
  signal?: AbortSignal
) => Promise<ArchiveRedditResult>;
export type CommunityState = (name: string, reddit: ArchiveRedditRead) => Promise<CommunityKind>;
export interface ArchiveOptions {
  autoRetries?: number;
  autoRetryWaits?: readonly number[];
  readSettings?: () => Promise<ArchivePreferences>;
  getOwner?: (() => string) | null;
  observe?: boolean;
  communityState?: CommunityState;
  reddit?: ArchiveRedditRead;
  archive?: ArchiveRead;
}

export interface CommunityCacheEntry {
  inFlight: boolean;
  expires: number;
  pending?: Promise<CommunityKind>;
}

export interface ArchiveItem extends RTNormalizedPost {
  over_18?: boolean;
  nsfw?: boolean;
  created_utc?: number;
  link_flair_text?: string;
  linkId?: string;
  is_self?: boolean;
  selftext?: string;
}

export interface ArchiveSearchPlan {
  author?: string;
  server: RCSParsedQuery;
  residual: boolean;
}

interface ArchiveLoadState {
  error?: ArchiveError | null;
  loading: boolean;
  hasMore: boolean;
  cursor: string | null;
  stalled?: boolean;
  autoRetryTimer?: ArchiveTimer | null;
  autoRetryFor?: ArchiveError | null;
  gen?: number;
  autoRetryAt?: number;
  autoRetries?: number;
}

export interface ArchiveThreadState extends ArchiveLoadState {
  route: ThreadRoute;
  post: RTNormalizedPost | null | undefined;
  items: RTNormalizedComment[];
  seen: Set<string>;
  beforeCount?: number;
  missing?: boolean;
  loadingMore?: boolean;
  emptyPages?: number;
  hiddenTop?: number;
  shownTop?: number;
  postEl?: HTMLElement;
  commentsEl?: HTMLElement;
  toolbarEl?: HTMLElement;
  searchEl?: HTMLElement | null;
  nodes?: Map<string, HTMLElement>;
  parkedCollapsed?: Set<string>;
  commentWindow?: Omit<RTScrollWindow, 'track'> & {
    track(
      node: HTMLElement,
      key: string,
      build: (gap: HTMLElement) => HTMLElement,
      options?: { release?: (node: HTMLElement) => void; keep?: (node: HTMLElement) => boolean }
    ): void;
  };
  nativeModulesRequested?: boolean;
  nativeModulesError?: ArchiveError | null;
  modulesController?: AbortController;
  focused?: boolean;
  commentSort?: string;
  childOrder?: Map<string, string[]> | null;
  shownReplies?: Map<string, number> | null;
  closeCommentSearch?: (options?: { focus?: boolean }) => void;
  runCommentSearch?: (text: string) => void;
  commentQuery?: string;
  commentField?: HTMLElement;
  searchedCount?: number;
  moreEls?: Map<string, HTMLElement>;
  placeArchiveReplies?: (parent: string, node: HTMLElement, depth: number) => void;
}

export interface ArchiveStateSpec {
  scope: 'feed' | 'search';
  name: string;
  tab: 'posts' | 'comments';
  media: boolean;
  asc: boolean;
  range: { after?: number | null; before?: number | null } | null;
  parsed: RCSParsedQuery | null;
  plan: ArchiveSearchPlan | null;
  query: string;
  flair?: string;
  nsfw?: NsfwFilter;
  sortMode?: SortMode;
}

export interface SavedArchiveGap {
  className: string;
  ui?: string;
  style: string;
  media?: string;
}

export interface ArchiveState extends ArchiveLoadState, ArchiveStateSpec {
  key: string;
  items: ArchiveItem[];
  seen: Set<string>;
  started: boolean;
  searchedBackTo: number | null;
  mode: string;
  gen: number;
  cards: Map<string, HTMLElement>;
  fillController?: AbortController | null;
  cardWindow?: RTScrollWindow | null;
  stashedCards?: Map<string, WeakRef<HTMLElement>> | null;
  stashedGaps?: Map<string, SavedArchiveGap> | null;
  want?: number;
  paused?: boolean;
  scanFills?: number;
  rankKey?: string;
  rankShown?: string[];
  textLocal?: boolean;
  visibleMemo?: {
    input: ArchiveItem[];
    length: number;
    key: string;
    filterModel: RTFeedFiltersApi | undefined;
    after?: number | null;
    before?: number | null;
    oldest: number;
    items: ArchiveItem[];
  };
}

export interface ArchiveSearch {
  key: string;
  route: SearchRoute;
  kind: CommunityKind | null;
  inactive?: boolean;
  checking?: boolean;
  hidden?: RTWeakElementMap<HTMLElement, HTMLElement['hidden']>;
  states?: Map<string, ArchiveState>;
  staleMain?: HTMLElement | null;
  staleSince?: number;
  settleTimer?: ArchiveTimer;
  host?: HTMLElement;
  list?: HTMLElement;
  foot?: HTMLElement;
  sentinel?: HTMLElement;
  notice?: HTMLElement;
  sidebar?: HTMLElement;
  main?: HTMLElement;
  io?: IntersectionObserver;
  started?: boolean;
  tabGroups?: RTWeakElementMap<ArchiveTabGroup, { names?: string[]; pages?: number; index?: number }>;
  sortEdits?: RTWeakElementMap<
    Element,
    { attributes: Map<string, { old: string | null; value: string }>; listener?: EventListener }
  >;
  sortTextEdits?: RTWeakElementMap<Text, { old: string; value: string }>;
  renderedCount?: number;
  renderedItems?: ArchiveItem[];
  rules?: WeakMap<ArchiveItem, HTMLElement>;
}

export interface ArchiveTabGroup extends HTMLElement {
  pages?: number;
  pageNames?: string[];
  enablePaging?(pages: string[], index?: number): void;
  pageIndex?: number;
}

export type SearchField = HTMLElement & { value: string };
export type ArchiveViewApi = Omit<NonNullable<typeof RTArchiveView>, 'createScrollWindow'> & {
  createScrollWindow(
    root: Element,
    nodes: Map<string, HTMLElement>,
    onChange?: (changed: HTMLElement[]) => void
  ): ArchiveScrollWindow;
};
export interface ArchiveScrollWindow extends Omit<RTScrollWindow, 'track'> {
  track(
    node: HTMLElement,
    key: string,
    build: (gap: HTMLElement) => HTMLElement,
    options?: { release?: (node: HTMLElement) => void; keep?: (node: HTMLElement) => boolean }
  ): void;
}
export type ArchiveSearchCore = NonNullable<typeof RCSCore> & {
  toArchiveQuery(parsed: RCSParsedQuery): string;
  highlightRanges?(text: string, parsed: RCSParsedQuery): [start: number, end: number][];
};

export type ArchiveGlobal = typeof globalThis & {
  RCSMessages?: { getSelfIdentity?(): { id?: string } | null };
  RTSubredditArchiveStyles?: string;
  RTSubredditArchive?: object;
};
export type ArchiveFeedState = ArchiveState & { want: number; paused: boolean; scanFills: number };
export type ArchiveDropdown = {
  wrap: HTMLElement;
  button: HTMLButtonElement;
  text: HTMLElement;
  menu: HTMLElement;
};
export type PhoneChoice = { key: string; label: string; subtitle?: string; apply(): void };
export type ElementFor<T extends string> = T extends keyof HTMLElementTagNameMap
  ? HTMLElementTagNameMap[T]
  : HTMLElement;
