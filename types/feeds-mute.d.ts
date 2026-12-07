// Globals assigned by src/feeds/mute-*.ts, content-mute.ts, feed-filters.ts, feed-sheet.ts, list-filters.ts,
// public-browser.ts, community-icons.ts, smooth-scroll.ts and text-select.ts.

type RTMuteKind = 'keyword' | 'user' | 'subreddit' | 'domain' | 'flair';
type RTMuteMatchMode = 'word' | 'contains' | 'regex';
type RTMuteTarget = 'title' | 'body' | 'comment';
type RTMuteScope = 'everywhere' | 'onlyOn' | 'everywhereBut';

interface RTMuteRule {
  id: string;
  kind: RTMuteKind;
  pattern: string;
  matchMode: RTMuteMatchMode;
  caseSensitive: boolean;
  unless: string;
  targets: RTMuteTarget[];
  scope: RTMuteScope;
  subreddits: string[];
  enabled: boolean;
  expiresAt: number;
  createdAt: number;
}

interface RTMuteStore {
  schema: 1;
  rules: RTMuteRule[];
  allowlistSubreddits: string[];
}

interface RTMuteExpiryPreset {
  readonly id: string;
  readonly label: string;
  readonly ms: number;
}

type RTMuteRegexCheck =
  | { ok: false; error: string }
  | { ok: true; source: string; inlineCaseInsensitive: boolean | null };

type RTMuteTextTest = (text: string, lower: string) => boolean;

interface RTMuteCompiledItem {
  rule: RTMuteRule;
  subSet: Set<string> | null;
  targets: Set<RTMuteTarget>;
  testText: RTMuteTextTest | null;
  testUnless: ((text: string) => boolean) | null;
  order: number;
}

interface RTMuteCompiled {
  allowlist: Set<string>;
  active: RTMuteCompiledItem[];
  totalActive: number;
  postChecks: RTMuteCompiledItem[];
  postExact: {
    user: Map<string, RTMuteCompiledItem>;
    subreddit: Map<string, RTMuteCompiledItem>;
    domain: Map<string, RTMuteCompiledItem>;
  };
  commentChecks: RTMuteCompiledItem[];
  commentExact: { user: Map<string, RTMuteCompiledItem>; subreddit: Map<string, RTMuteCompiledItem> };
  hasCommentRules: boolean;
  hasCommentBodyRules: boolean;
  hasFlairRules: boolean;
  needsFold: boolean;
}

interface RTMuteHit {
  rule: RTMuteRule;
  reason: string;
}

interface RTMutePostMeta {
  subreddit?: string;
  author?: string;
  domain?: string;
  url?: string;
  title?: string;
  body?: string;
  flair?: string;
}

interface RTMuteCommentMeta {
  subreddit?: string;
  author?: string;
  body?: string;
}

interface RTMuteMatchOptions {
  includeBody?: boolean;
  contextSubreddit?: string;
  contextUser?: string;
}

interface RTMuteRuleSeed {
  kind: RTMuteKind;
  pattern: string;
  targets: RTMuteTarget[];
  matchMode?: RTMuteMatchMode;
  long?: true;
}

type RTMuteImportResult =
  | { ok: false; error: string; rules: RTMuteRule[]; skipped: number }
  | { ok: true; rules: RTMuteRule[]; skipped: number };

interface RTMuteModelApi {
  readonly STORAGE_KEY: string;
  readonly MAX_RULES: number;
  readonly MAX_PATTERN_LEN: number;
  readonly MAX_UNLESS_LEN: number;
  readonly MAX_SCAN_CHARS: number;
  readonly MAX_ALLOWLIST_SUBS: number;
  readonly KINDS: readonly RTMuteKind[];
  readonly MATCH_MODES: readonly RTMuteMatchMode[];
  readonly TARGETS: readonly RTMuteTarget[];
  readonly SCOPES: readonly RTMuteScope[];
  readonly EXPIRY_PRESETS: readonly RTMuteExpiryPreset[];
  normalizeSubreddit(raw: unknown): string;
  normalizeSubList(list: unknown, max?: number): string[];
  normalizeUsername(raw: unknown): string;
  normalizeDomain(raw: unknown): string;
  validateSafeRegex(rawPattern: unknown): RTMuteRegexCheck;
  normalizeRule(raw: unknown, fallbackIndex?: number): RTMuteRule | null;
  normalizeStore(raw: unknown, options?: { pruneExpired?: boolean; now?: number }): RTMuteStore;
  compileRules(store: unknown, now?: number): RTMuteCompiled;
  matchPost(
    compiled: RTMuteCompiled | null | undefined,
    meta: RTMutePostMeta | null | undefined,
    options?: RTMuteMatchOptions
  ): RTMuteHit | null;
  matchComment(
    compiled: RTMuteCompiled | null | undefined,
    meta: RTMuteCommentMeta | null | undefined,
    options?: RTMuteMatchOptions
  ): RTMuteHit | null;
  reasonLabel(rule: RTMuteRule): string;
  ruleFromText(raw: unknown): RTMuteRuleSeed | null;
  importResFilteReddit(input: unknown): RTMuteImportResult;
  mergeImportedRules(existingStore: unknown, incomingRules: unknown): { store: RTMuteStore; added: number };
}
declare var RTMuteModel: Readonly<RTMuteModelApi> | undefined;

declare var RTMuteMenu: Readonly<{ ID: string; sync(): Promise<void> }> | undefined;

interface RTMuteBrokerMessage {
  scope?: string;
  action?: string;
  rule?: Partial<RTMuteRule>;
  patch?: Partial<RTMuteRule>;
  id?: unknown;
  enabled?: unknown;
  subreddits?: unknown;
  store?: unknown;
  text?: unknown;
}
interface RTMuteBrokerReply {
  ok: boolean;
  store?: RTMuteStore;
  rule?: RTMuteRule;
  duplicate?: boolean;
  removed?: boolean;
  added?: number;
  skipped?: number;
  error?: string;
}
declare var RTMuteBroker:
  | Readonly<{ handle(message: RTMuteBrokerMessage, sender: RTMessageSender): Promise<RTMuteBrokerReply> }>
  | undefined;

// Reddit's MAIN-world anonymous transport (src/feeds/public-browser.ts): reads one same-origin HTML answer.
declare var RTPublicBrowser: Readonly<{
  read(url: string | URL, options?: { signal?: AbortSignal; refresh?: boolean }): Promise<string>;
  close(): void;
  hasSession(): boolean;
  isSupported(): boolean;
}>;

interface RTCommunityIconsOptions {
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  doc?: Document | (() => Document);
  Parser?: () => typeof DOMParser;
  hint?: (name: string) => string | undefined;
  setTimer?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  now?: () => number;
  gap?: number;
  concurrency?: number;
  pause?: number;
  max?: number;
  storage?: Storage | (() => Storage);
}
interface RTCommunityIconCard {
  url: string | null;
  color: string;
}
interface RTCommunityIconsClient {
  get(sub: unknown): Promise<string | null>;
  peek(sub: unknown): string | null | undefined;
  prime(sub: unknown, url: unknown): boolean;
  color(sub: unknown): string;
  stats(): { cached: number; queued: number; active: number; pausedUntil: number };
}
declare var RTCommunityIcons:
  | Readonly<
      Pick<RTCommunityIconsClient, 'get' | 'peek' | 'prime' | 'color'> & {
        create(options?: RTCommunityIconsOptions): Readonly<RTCommunityIconsClient>;
        parseCard(html: unknown, Parser?: typeof DOMParser): string | null;
        readCard(html: unknown, Parser?: typeof DOMParser): RTCommunityIconCard;
        safeUrl(value: unknown): string;
        safeColor(value: unknown): string;
        normalize(value: unknown): string;
      }
    >
  | undefined;

interface RTSmoothScrollOptions {
  doc?: Document;
  readSettings?: () => Promise<Partial<RTSettings> | null>;
  observe?: boolean;
}
declare class RTSmoothScrollController {
  constructor(options?: RTSmoothScrollOptions);
  readonly ready: Promise<void>;
  configure(settings: Partial<RTSettings> | null): void;
  sync(): void;
  reveal(unit: Element | null | undefined): boolean;
  destroy(): void;
}
declare var RTSmoothScroll:
  | Readonly<{
      Smooth: typeof RTSmoothScrollController;
      area(path?: string): RTSurface;
      enabled(settings: Partial<RTSettings> | null | undefined, name: RTSurface): boolean;
      reveal(unit: Element | null | undefined): boolean;
    }>
  | undefined;

interface RTTextSelectControllerOptions {
  win?: Window;
  doc?: Document;
}
declare class RTTextSelectController {
  constructor(options?: RTTextSelectControllerOptions);
  configure(settings: Partial<RTSettings> | null | undefined): void;
}
declare var RTTextSelect: Readonly<{ Controller: typeof RTTextSelectController }> | undefined;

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

// ---- Feed filters (src/feeds/feed-filters.ts, list-filters.ts, feed-sheet.ts) ----

interface RTFeedFilterItem {
  created?: number | string;
  kind?: string;
  subreddit?: string;
  postType?: string;
}

interface RTFeedFilterChip {
  id: string;
  label: string;
  icon: string;
  community?: string;
  remove(state: RTFeedFilterState): RTFeedFilterState;
}

interface RTSubredditCount {
  key: string;
  count: number;
}

interface RTSubredditPanelData {
  entries: RTSubredditCount[];
  picked: string[];
  source: string;
}

interface RTSubredditPanel {
  el: HTMLElement;
  list: HTMLElement;
  note: HTMLElement;
  input: HTMLInputElement;
  back: HTMLElement | null;
  head: HTMLElement;
  render(data?: RTSubredditPanelData): void;
  reset(): void;
  readonly data: RTSubredditPanelData | undefined;
}

interface RTTypeOptions {
  all: HTMLElement;
  rows: Map<string, HTMLElement>;
  elements: HTMLElement[];
  sync(selected: readonly string[]): void;
}

interface RTFeedFiltersApi {
  readonly types: readonly string[];
  readonly typeLabels: Readonly<Record<string, string>>;
  readonly typeIcons: Readonly<Record<string, string>>;
  readonly typeSections: readonly { label: string; types: readonly string[] }[];
  readonly presets: readonly { id: string; label: string; seconds: number }[];
  readonly hourPreset: { id: string; label: string; seconds: number };
  readonly allPresets: readonly { id: string; label: string; seconds: number }[];
  readonly sorts: readonly string[];
  readonly maxSubreddits: number;
  readonly params: Readonly<Record<string, string>>;
  readonly iconNames: readonly string[];
  createPagerPacer(options?: {
    win?: Window;
    scope: () => Element | null | undefined;
    active: () => boolean;
    budget?: number;
    gapMs?: number;
    attr?: string;
    near?: number;
    idleRefills?: number;
    idleMs?: number;
  }): RTFeedPagerPacer;
  empty(): RTFeedFilterState;
  clone(state: RTFeedFilterState): RTFeedFilterState;
  parse(search?: string): RTFeedFilterState;
  serialize(state: RTFeedFilterState): Record<string, string>;
  isActive(state: RTFeedFilterState): boolean;
  equal(a: RTFeedFilterState, b: RTFeedFilterState): boolean;
  applyToSearch(search: string, state: RTFeedFilterState): string;
  write(
    state: RTFeedFilterState,
    options?: { location?: Pick<Location, 'search' | 'pathname' | 'hash'>; history?: History }
  ): boolean;
  read(loc?: Pick<Location, 'search'>): RTFeedFilterState;
  dateRange(state: Pick<RTFeedFilterState, 'date'>, now?: number): { after: number; before: number | null } | null;
  predicate(state: RTFeedFilterState, now?: number): (item: RTFeedFilterItem) => boolean;
  normalizeType(value: unknown): string;
  inferType(post: unknown): string;
  countSubreddits(items: Iterable<{ subreddit?: string }>): Map<string, RTSubredditCount>;
  mergeCounts(
    buckets: Iterable<{ key: string; count?: number | string }> | null | undefined,
    loaded?: Iterable<{ subreddit?: string }>
  ): RTSubredditCount[];
  dateLabel(date: RTFeedFilterDate | null): string;
  dateShort(date: RTFeedFilterDate | null, now?: Date): string;
  subLabel(name: string): string;
  valueLabels(state: RTFeedFilterState, now?: Date): { date: string; type: string; sub: string };
  chipList(state: RTFeedFilterState): RTFeedFilterChip[];
  renderChips(
    container: HTMLElement,
    state: RTFeedFilterState,
    options: {
      onChange: (next: RTFeedFilterState) => void;
      make: typeof import('../src/posts/discovery/dom-helpers').make;
      glyph: (kind?: string) => Element;
    }
  ): void;
  fitRail(container: Element | null | undefined, options?: { badgeFor?: Element | null }): void;
  releaseRail(container: Element | null | undefined): void;
  appliedRow(ui: RTFeedSheetUi, container: Element | null | undefined): HTMLElement | null;
  openApplied(container: HTMLElement, anchor: HTMLElement): void;
  appliedCount(container: HTMLElement): number;
  pill(chip: RTFeedPillChip, options: RTFeedPillOptions): HTMLElement;
  parsedElement(tag: string, cls?: string): HTMLElement;
  menuOption(ctx: RTFeedMenuContext, options: RTFeedMenuOption): HTMLElement;
  markChecked(ctx: RTFeedMenuContext, el: HTMLElement, checked: boolean): void;
  plainContext(glyph: (name: string) => Element | null, options?: { role?: string }): RTFeedMenuContext;
  sectionLabel(text: string): HTMLElement;
  typeOptions(ctx: RTFeedMenuContext, options: RTFeedTypeOptionsOptions): RTTypeOptions;
  submenuHeader(label: string, onBack: () => void): { head: HTMLElement; back: HTMLButtonElement };
  subredditPanel(options: {
    ctx: RTFeedMenuContext;
    onBack?: (() => void) | null;
    onToggle: (name: string) => void;
    max?: number;
    limit?: number;
    nativeHeader?: boolean;
    onClear?: (() => void) | null;
    clearLabel?: string;
  }): RTSubredditPanel;
  communityIcon(name: string, size?: number, placeholder?: string): HTMLElement;
  loadIcon(span: Element): void;
  svgIcon(name: string, size?: number): HTMLElement | SVGSVGElement | null;
  subName(value: unknown): string;
  pastFeedStart(start: Element | null | undefined): boolean;
  toFeedStart(start: Element | null | undefined): boolean;
  keepFeedStart<T>(start: Element | null | undefined, change: () => T): T;
}

interface RTListFilterControls {
  readonly bar: HTMLElement;
  readonly row: HTMLElement | null;
  readonly button: HTMLElement;
  readonly chips: HTMLElement;
  owns(node: Node): boolean;
  place(row: Element | null, options?: { parent?: Element | null; before?: Element | null }): void;
  renderChips(): void;
  sync(): void;
  refreshCommunities(): void;
  close(focus?: boolean): void;
  destroy(): void;
}

interface RTListFilterNativeList {
  attach(options: { feed: HTMLElement; main: HTMLElement | null }): void;
  detach(): void;
  leave(): void;
  sweep(): void;
}

declare var RTListFilters:
  | Readonly<{
      Controls: new (options: {
        read: () => RTFeedFilterState;
        apply: (next: RTFeedFilterState) => void;
        communities?: () => { entries: RTSubredditCount[]; source: string };
        dateLabel?: string;
      }) => RTListFilterControls;
      NativeList: new (options?: {
        keepLimit?: number;
        holdMs?: number;
        reload?: () => void;
      }) => RTListFilterNativeList;
      viewRow(main: Element | null | undefined): HTMLElement | null;
      carryParams(root: Element | null | undefined, state: RTFeedFilterState | null | undefined): void;
      readState(loc?: Pick<Location, 'search'>): RTFeedFilterState;
      readonly LABEL: string;
      readonly FILTERED: string;
    }>
  | undefined;

// Provisional: provided by extension/comment-ergonomics-model.js

interface RTContentMuteCommunity {
  key: string;
  count: number;
  icon?: string;
  matched?: boolean;
}
interface RTContentMuteCounts {
  mutedPostCount: number;
  mutedCommentCount: number;
}
type RTContentMuteSend = (message: RTMuteBrokerMessage) => Promise<RTMuteBrokerReply>;
interface RTContentMuteOptions {
  win?: Window & typeof globalThis;
  doc?: Document;
  send?: RTContentMuteSend;
  readSettings?: () => Partial<RTSettings> | null | Promise<Partial<RTSettings> | null>;
  readStore?: () => Promise<RTMuteStore | null>;
  observe?: boolean;
}
interface RTContentMutePostMeta extends RTMutePostMeta {
  id: string;
  title: string;
  body: string;
  author: string;
  subreddit: string;
  domain: string;
  url: string;
  flair: string;
}
interface RTContentMuteCommentMeta {
  thingId: string;
  author: string;
  body: string;
  subreddit: string;
}
interface RTContentMuteManagerStart {
  edit?: string;
  prefill?: RTMuteRuleSeed | null;
}
declare class RTContentMuteController {
  constructor(options?: RTContentMuteOptions);
  readonly ready: Promise<unknown>;
  configure(raw: Partial<RTSettings> | null | undefined): unknown;
  setStore(rawStore: unknown, options?: { scan?: boolean }): void;
  applyAll(): void;
  destroy(): void;
}
declare var __rtContentMuteTest: boolean | undefined;

declare var RTContentMute:
  | Readonly<{
      Controller: typeof RTContentMuteController;
      extractPostMeta(card: Element, includeBody: boolean, fallbackAuthor?: string): RTContentMutePostMeta;
      extractCommentMeta(comment: Element, contextSubreddit: string, includeBody?: boolean): RTContentMuteCommentMeta;
      contextSubredditFromPath(pathname: string): string;
    }>
  | undefined;

declare var RTMobileHomeHeader:
  | Readonly<{
      HomeHeader: new (options?: { settings?: unknown }) => {
        setModes(value: unknown): void;
        destroy(): void;
      };
      navKey(path: string): keyof RTSettings | '';
      NAV_DEFAULTS: Readonly<Partial<Record<keyof RTSettings, RTNavMode>>>;
    }>
  | undefined;
