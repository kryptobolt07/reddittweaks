/* Ambient declarations for the page globals the post-discovery controller reads (src/posts/discovery/*). */

declare var __rtCardClickFallback: boolean | undefined;
declare var __rtSearchTipsKey: boolean | undefined;

// Shared page globals (extension/*.js and src/posts/*.js attach these to globalThis).
declare var RTNativeRemoval: Readonly<typeof import('../src/posts/native-removal')> | undefined;

// A node of a parsed search expression (extension/search-core.js).
interface RCSQueryNode {
  type: string;
  text?: string;
  field?: string;
  value?: string;
  child?: RCSQueryNode;
  children?: RCSQueryNode[];
}

interface RCSParsedQuery {
  terms: string[];
  phrases: string[];
  excluded: string[];
  from: string[];
  after: string[];
  before: string[];
  hasLink: boolean;
  hasImage: boolean;
  hasFile: boolean;
  hasVideo: boolean;
  hasAudio: boolean;
  hasGif: boolean;
  invalid: boolean;
  errors: string[];
  expr: RCSQueryNode;
  hasOperators: boolean;
  explicitBoolean?: boolean;
  authors?: string[];
  subreddits?: string[];
}

interface RCSSearchTip {
  field?: string;
  syntax: string;
  meaning: string;
  example: string;
}

declare var RCSCore:
  | {
      parseQuery(query?: string, options?: { scopes?: string[]; fields?: readonly string[] }): RCSParsedQuery;
      matchRecord(parsed: RCSParsedQuery | string | null, record?: RTSearchRecord, options?: object): boolean;
      splitQuery(
        parsed: RCSParsedQuery | string | null,
        supported?: readonly string[]
      ): { server: RCSParsedQuery; residual: boolean };
      toRedditQuery(parsed: RCSParsedQuery | string | null): string;
      searchTips(options?: { fields?: readonly string[] }): { tips: RCSSearchTip[] } | null;
    }
  | undefined;

declare var RCSDirectory:
  | {
      getOwner(): string;
      onChange(listener: (value?: { owner?: string }) => void): () => void;
    }
  | undefined;

declare var RTPostMenuDOM:
  | Readonly<{
      inline: string;
      sheet: string;
      holds(menu: Element | null | undefined, selector: string): boolean;
      glyph(name: string): SVGElement | null;
      panelRect(menu: Element | null | undefined): DOMRect | null;
      swallowPress(event: Event, target: Element | null | undefined): void;
      placeAt(menu: HTMLElement, at: DOMRect, w: number, h: number): void;
      isMenuMutation(record: MutationRecord): boolean;
      retainAction(portal: Element | null | undefined, selector: string): void;
      reconcile(slot: Element | null | undefined): void;
      clampMenu(menu: HTMLElement): void;
      prepareOpen(menu: Element | null | undefined): void;
      closeSubmenu(restore?: boolean): void;
      onlyMenuChanges(records: MutationRecord[]): boolean;
    }>
  | undefined;

declare var RTPageArrival:
  | {
      note(force?: boolean): void;
      leaving(again: () => void): boolean;
    }
  | undefined;

declare var RTProfileNoticeGuard:
  | {
      refresh(records?: MutationRecord[]): void;
      setEnabled(value?: boolean | string, showBlocked?: boolean): void;
      syncEnabled?(value?: boolean | string, showBlocked?: boolean): void;
      unavailableNotice?(): { notice: HTMLElement; anchor: HTMLElement; state: 'deleted' | 'banned' } | null;
      notFoundNotice(doc?: Document): HTMLElement | null;
      resolveBlockedNotice(username: string, confirmed: boolean): void;
      completeBlockedProfile(username: string): void;
      emptyTemplate?(): Element | null;
      settings: Promise<RTSettingsResponse> | undefined;
    }
  | undefined;

declare var RTCommunityIcons:
  | {
      get?(subreddit: string): Promise<string | null | undefined>;
      prime?(subreddit: string, icon: string): void;
    }
  | undefined;

declare var RTPostDiscovery:
  | Readonly<{
      Discovery: typeof import('../src/posts/discovery/controller').Discovery;
      pageRoute: typeof import('../src/posts/discovery/route-identity').pageRoute;
      glyph: typeof import('../src/posts/discovery/icons').glyph;
      redditRead: typeof import('../src/posts/discovery/reads').redditRead;
      archiveCard: typeof import('../src/posts/discovery/archive-card').archiveCard;
      clipFade: typeof import('../src/posts/discovery/dom-helpers').clipFade;
      navSkeleton: typeof import('../src/posts/discovery/dom-helpers').navSkeleton;
      PROFILE_REDDIT_SEARCH_CAPABILITIES: readonly string[];
      avatarHint(name?: string): string;
    }>
  | undefined;

declare var RTThreadRestore:
  | Readonly<{
      ThreadRestore: abstract new (...args: never[]) => object;
      postIdOf(path?: string): string;
    }>
  | undefined;

// ---- Feed filters (extension/feed-filters.js, list-filters.js, feed-sheet.js, date-picker.js, archive-query.js) ----

type RTFeedFilterDate = { preset: string } | { from: string; to: string; preset?: undefined };

interface RTFeedFilterState {
  date: RTFeedFilterDate | null;
  types: string[];
  subreddits: string[];
  sort: string | null;
}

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

// How menu rows are built and activated by the host menu (Reddit's rpl-menu or our own plain rows).
interface RTMenuContext {
  row(label: string, icon: string | Node | null): HTMLElement;
  activate(el: HTMLElement, fn: (event: Event) => void): void;
  glyph(name: string): SVGElement | Element | null;
}

interface RTMenuOptionOptions {
  label: string;
  subtitle?: string;
  icon?: string | Node | false | null;
  checked?: boolean;
  onSelect: (event: Event) => void;
  value?: string;
  tail?: string;
  slot?: boolean;
}

interface RTTypeOptions {
  all: HTMLElement;
  rows: Map<string, HTMLElement>;
  elements: HTMLElement[];
  sync(selected: string[]): void;
}

interface RTPagerPacer {
  page(): void;
  sync(): void;
  readonly left: number;
  destroy(): void;
}

interface RTFeedSheetRowOptions {
  label: string;
  subtitle?: string;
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
  action?: { label: string; icon?: Node | null; onSelect: (event: Event) => unknown; confirm?: boolean; busy?: string } | null;
}

interface RTFeedSheetChipItem {
  heading?: string;
  label?: string;
  selected?: boolean;
  icon?: Node | null;
  keepOpen?: boolean;
  onSelect?: (event: Event) => void;
}

interface RTFeedSheetPage {
  title: string;
  build: (body: HTMLElement, ui: RTFeedSheetUi) => void;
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
  }): RTPagerPacer;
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
  fitRail(container: HTMLElement | null | undefined, options?: { badgeFor?: Element | null }): void;
  releaseRail(container: HTMLElement): void;
  appliedRow(ui: RTFeedSheetUi, container: HTMLElement | null): HTMLElement | null;
  openApplied(container: HTMLElement, anchor: HTMLElement): void;
  appliedCount(container: HTMLElement): number;
  pill(
    chip: Pick<RTFeedFilterChip, 'id' | 'label' | 'icon' | 'community'>,
    options: {
      make: typeof import('../src/posts/discovery/dom-helpers').make;
      glyph: (kind?: string) => Element;
      onRemove: () => void;
    }
  ): HTMLElement;
  parsedElement(tag: string, cls?: string): HTMLElement;
  menuOption(ctx: RTMenuContext, options: RTMenuOptionOptions): HTMLElement;
  markChecked(ctx: RTMenuContext, el: HTMLElement, checked: boolean): void;
  plainContext(glyph: (name: string) => Element | null, options?: { role?: string }): RTMenuContext;
  sectionLabel(text: string): HTMLElement;
  typeOptions(
    ctx: RTMenuContext,
    options: {
      append: (el: HTMLElement) => void;
      onToggle: (type: string) => void;
      onClear: () => void;
      iconSize?: number;
      allIcon?: string | false;
      outline?: boolean;
    }
  ): RTTypeOptions;
  submenuHeader(label: string, onBack: () => void): { head: HTMLElement; back: HTMLElement };
  subredditPanel(options: {
    ctx: RTMenuContext;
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
  svgIcon(name: string, size?: number): SVGElement | HTMLElement | null;
  subName(value: unknown): string;
  pastFeedStart(start: Element | null | undefined): boolean;
  toFeedStart(start: Element | null | undefined): boolean;
  keepFeedStart<T>(start: Element | null | undefined, change: () => T): T;
}

declare var RTFeedSheet:
  | Readonly<{
      open(options: {
        title: string;
        build: (body: HTMLElement, ui: RTFeedSheetUi) => void;
        returnFocus?: Element | null;
        onClose?: (() => void) | null;
        modal?: boolean;
        className?: string;
      }): { close(): void; refresh(focus?: string): void; root: HTMLElement } | void;
      close(): void;
      postTypeRows(
        ui: RTFeedSheetUi,
        options: { selected: string[]; onClear: () => void; onToggle: (type: string) => void }
      ): void;
      isOpen(): boolean;
    }>
  | undefined;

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
    }>
  | undefined;

interface RCSDatePickerSelection {
  mode: string;
  start: string;
  end: string;
}

interface RCSDatePickerInstance {
  applied: RCSDatePickerSelection;
  open: boolean;
  show(mode?: string): void;
  close(restore?: boolean): void;
}

declare var RCSDatePicker:
  | {
      hosted(options: {
        anchor?: () => Element | null | undefined;
        toggles?: boolean;
        parent?: () => Element;
        label?: string;
        onChange?: (bounds?: { from?: string; to?: string }, summary?: string) => void;
        onClose?: (restore?: boolean) => void;
      }): RCSDatePickerInstance;
      toRange(bounds?: { from?: string; to?: string }): { from: string; to: string } | null;
      fromRange(range: RTFeedFilterDate | { from?: string; to?: string } | null | undefined): RCSDatePickerSelection;
    }
  | undefined;

interface RTArchiveSearchPage {
  items: RTNormalizedPost[];
  searchedBackTo: number | null | undefined;
  hasMore: boolean;
  serverFiltered: boolean;
  cursor: string | null;
  stalled: boolean;
  scanned: number;
  mode: string;
  textLocal: boolean;
}

declare var RTArchiveQuery:
  | Readonly<{
      search(options: {
        kind?: string;
        author?: string;
        subreddit?: string;
        parsed?: RCSParsedQuery | null;
        text?: string;
        after?: number | null;
        before?: number | null;
        sort?: string;
        cursor?: string | number | null;
        postTypes?: string[];
        flair?: string;
        over18?: boolean;
        maxPages?: number;
        signal?: AbortSignal;
        send?: (message: Record<string, unknown>) => Promise<unknown>;
        titles?: boolean;
        textLocal?: boolean;
      }): AsyncGenerator<RTArchiveSearchPage, void, undefined>;
      aggregate(options: {
        kind?: string;
        author?: string;
        subreddit?: string;
        by?: string;
        after?: number | null;
        before?: number | null;
        signal?: AbortSignal;
      }): Promise<{ ok?: boolean; buckets?: { key: string; count?: number | string }[] } | null>;
    }>
  | undefined;

// Removal verdicts (extension/removal-model.js) and the page's own-removal monitor (extension/own-removal.js).
interface RTRemovalEvidenceInput {
  kind?: string;
  name?: string;
  body?: string;
  selftext?: string;
  title?: string;
  created_utc?: number;
  created?: number;
  retrieved_on?: number;
  removed_by_category?: string | null;
  removal_reason?: string | null;
  locked?: boolean;
  subreddit_type?: string;
  quarantine?: boolean;
  visibilityKnown?: boolean;
  nativeRemoved?: boolean;
}

interface RTRemovalPublicView {
  verified?: boolean;
  visibility?: string;
  moderation?: string;
  status?: string;
}

declare var RTRemovalModel:
  | {
      checkEnabled(settings: RTSettings | null | undefined, key: string): boolean;
      checkedAgo(at: number, now?: number): string;
      STATES: Readonly<Record<string, { label: string; confidence?: string }>>;
      classify(input: {
        author: RTRemovalEvidenceInput;
        publicView?: RTRemovalPublicView | null;
        archive?: RTRemovalEvidenceInput | null;
        archiveStatus?: string;
      }): import('../src/posts/discovery/removal-types').RemovalVerdict;
      afterDeletion(
        archived: import('../src/posts/discovery/types').DiscoveryPost,
        options?: { deleted?: boolean; absent?: boolean }
      ): import('../src/posts/discovery/removal-types').RemovalVerdict | null;
      viewStale(
        item: {
          state?: string;
          flags?: string[];
          fullname: string;
          created: number;
          checkedAt: number;
        },
        now?: number
      ): boolean;
    }
  | undefined;

declare var RTOwnRemovalInstance:
  | { checker: import('../src/posts/discovery/removal-types').RemovalChecker }
  | undefined;

interface RTScrollWindow {
  observe(node: Element): void;
  unobserve(node: Element): void;
  forget(node: Element): void;
  clear(): void;
}

declare var RTArchiveView:
  | Readonly<{
      media(
        items: RTMediaItem[],
        options?: {
          alt?: string;
          compact?: boolean;
          postId?: string;
          href?: string;
          thread?: boolean;
        }
      ): HTMLElement | null;
      videoUnavailable(reason?: string, options?: object): HTMLElement;
      skeleton(options?: { lines?: number }): HTMLElement;
      createScrollWindow(list: Element, cards: unknown): RTScrollWindow;
      mediaSources?(post: unknown): { url?: string }[];
    }>
  | undefined;

declare var RTDownloadUI:
  | Readonly<{
      sync?(): void;
    }>
  | undefined;

declare var RTMarkdown:
  | Readonly<{
      render(text: string): Node | null;
      decode?(text: string): string;
      fromHtml(html: string): Node | null;
      renderComment(text: string, html?: string, media?: RTMediaItem[], options?: object): Node | null;
    }>
  | undefined;

interface Window {
  navigation?: {
    entries(): { url?: string }[];
    currentEntry?: { index: number } | null;
  };
}
