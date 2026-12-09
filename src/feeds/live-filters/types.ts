/* Shapes shared by the live feed filter controller and its method groups. Types only. */

export type Timer = ReturnType<typeof setTimeout> | number;

// The weak sets and maps replace the plain ones once the isolated-world post model loads.
export type ElementSet = Set<Element> | RTWeakElementSet<Element>;

export interface ParkedEntry {
  card: Element;
  marker: Comment;
}
export type ParkedMap = Map<Element, ParkedEntry> | RTWeakElementMap<Element, ParkedEntry>;

export interface FeedTally {
  evaluated: number;
  matching: number;
  released: boolean;
}
export interface FeedCounts {
  matching: number;
  evaluatedPosts: number;
}
export interface FeedPagination {
  source: string;
  pager: Element | null;
  seenIds: Set<string>;
  oldestSec: number;
  newestSec: number;
}
export interface Paging {
  key: string;
  pager: Element | null | undefined;
  emptyPages: number;
  stalled: boolean;
}
export interface FeedReloadState {
  feed: Element;
  sentinel: Comment;
  checkTimer: Timer;
  safetyTimer: Timer;
}
export interface LinkEntry {
  original: string;
  applied: string;
}
export interface CommunityCount {
  name: string;
  count: number;
}
export interface CommunityState {
  mode: 'show' | 'hide';
  names: string[];
}

export interface FlairPaint {
  background: string;
  color: string;
  tone: string;
  border: boolean;
  parts: Array<string | { image: string; alt: string }>;
}
export type FlairMap = Map<string, Map<string, FlairPaint | null>>;

export interface SavedPosition {
  id: string;
  href: string;
  offset: number;
  y: number;
}
export interface Departure extends SavedPosition {
  entry: string;
  feed: Element;
  opened?: boolean;
}
export interface ScrollReturn {
  feed: Element;
  until: number;
  stable: number;
  frame?: number;
}
export interface Leaving {
  main?: Element;
  feed?: Element;
}

export interface SortChoice {
  key: string;
  label: string;
  selected: boolean;
  url: URL;
  icon: string;
}
export interface SortGroup {
  node?: Element;
  current: string;
  choices: SortChoice[];
}
export interface FeedSorts {
  sorting: (SortGroup & { node: Element }) | null;
  range: SortGroup | null;
  country: SortGroup | null;
  state: SortGroup | null;
}
export interface ViewChoice {
  key: string;
  link: HTMLElement | null;
  label: string;
  selected: boolean;
  icon: Element | null;
}
export interface FeedView {
  node: Element;
  choices: ViewChoice[];
  current: string;
}
export interface AwaitingOption {
  active: boolean;
  disabled: boolean;
  note: string;
  toggle: () => void;
}

export interface Panel {
  root: HTMLElement;
  close: (focus?: boolean) => void;
}
export interface PanelHandle {
  close: (focus?: boolean) => void;
  place: () => void;
}
export interface PanelParts {
  panel: HTMLElement;
  list: HTMLElement;
  search: HTMLInputElement;
  render: () => void;
}
export interface FlairPanelOptions {
  active: string;
  onBack?: (() => void) | null;
  onChoose: (label: string) => void;
}
export interface SearchButton {
  button: HTMLButtonElement;
  text: HTMLElement;
  title: string;
}

export interface ArchiveScrollWindow {
  clear(): void;
  track(node: HTMLElement, key: string, build: () => HTMLElement): void;
}
export interface ArchiveContinuation {
  gen: number;
  controller: AbortController;
  seen: Set<string>;
  before: number | undefined;
  boundDay: string;
  cursor: string | null | undefined;
  items: RTNormalizedPost[];
  cards: Map<string, HTMLElement>;
  hasMore: boolean;
  stalled: boolean;
  loading: boolean;
  error: { message: string; code?: string } | null;
  searchedBackTo: number | null;
  types: string[];
  flair: string;
  nsfw: boolean;
  subreddit: string;
  root: HTMLElement;
  list: HTMLElement;
  foot: HTMLElement;
  cardWindow?: ArchiveScrollWindow | null;
}

export interface NoteState {
  mode: 'loading' | 'paused' | 'empty';
  checkedCount: number;
  stalled: boolean;
  isDate: boolean;
  hasNativeLoader: boolean;
}

// Content-script globals only this feature reads; the page-side scripts install them.
export interface LiveGlobals {
  RTArchiveQuery?: {
    search(options: {
      kind?: string;
      subreddit?: string;
      sort?: string;
      before?: number;
      cursor?: string;
      flair?: string;
      over18?: boolean;
      maxPages?: number;
      signal?: AbortSignal;
    }): AsyncGenerator<
      {
        items?: RTNormalizedPost[];
        searchedBackTo?: number | null;
        hasMore?: boolean;
        cursor?: string | null;
        stalled?: boolean;
      },
      void,
      unknown
    >;
  };
  RTArchiveView?: {
    createScrollWindow?(root: HTMLElement, nodes: Map<string, HTMLElement>): ArchiveScrollWindow | null;
  };
  RTPostMenuDOM?: { isMenuMutation(record: MutationRecord): boolean };
  RTProfileNoticeGuard?: { settings?: Promise<RTSettingsResponse> };
}

export interface SettingsMessage {
  scope?: string;
  action?: string;
  settings?: Partial<RTSettings>;
}

export interface CaughtError {
  name?: string;
  message?: string;
  code?: string;
}

// The slice of the controller that `open` and `openFeedMenu` default their anchor to; reading it through this keeps the
// method groups from depending on the controller type while they are being typed.
export interface OptionsHost {
  options: HTMLElement | null;
}

export interface SearchRow {
  label: string;
  selected: boolean;
  onSelect: () => void;
  check?: boolean;
  value?: string;
  icon?: string;
}
