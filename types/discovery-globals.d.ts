/* Ambient declarations for the page globals the post-discovery controller reads (src/posts/discovery/*). */

declare var __rtCardClickFallback: boolean | undefined;
declare var __rtSearchTipsKey: boolean | undefined;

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

// Chat-directory records read by the global search model (src/chat/global-search-model.ts).
interface RCSGlobalSearchRecord {
  name?: string;
  type?: string;
  timestamp?: number | string;
  membership?: string;
  status?: string;
  unread?: boolean;
  isUnread?: boolean;
  unreadCount?: unknown;
  participantIds?: string[];
  participants?: string[];
  aliases?: string[];
  accountUnavailable?: boolean;
  accountState?: string;
}
interface RCSGlobalSearchFilter {
  key: string;
  kind: string;
  value: string;
  label: string;
  token: string;
}
type RCSRecordSource<T> =
  | readonly T[]
  | Map<string, T>
  | { values(): IterableIterator<T> }
  | null
  | undefined;

declare var RCSCore:
  | {
      parseQuery(query?: string, options?: { scopes?: string[]; fields?: readonly string[] }): RCSParsedQuery;
      normalize(value?: unknown): string;
      dateBounds(options?: { from?: string; to?: string }): {
        start: number;
        end: number;
        active: boolean;
        invalid: boolean;
      };
      dayLabel(timestamp: number | string, now?: number): string;
      prepareQuery(
        parsed: RCSParsedQuery | string | null,
        options?: { wholeWord?: boolean; shortTermsWholeWord?: boolean },
        conversation?: object
      ): (record: { text?: string }) => boolean;
      matchRecord(parsed: RCSParsedQuery | string | null, record?: RTSearchRecord, options?: object): boolean;
      splitQuery(
        parsed: RCSParsedQuery | string | null,
        supported?: readonly string[]
      ): { server: RCSParsedQuery; residual: boolean };
      toRedditQuery(parsed: RCSParsedQuery | string | null): string;
      searchTips(options?: { fields?: readonly string[] }): { tips: RCSSearchTip[]; note: string } | null;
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

declare var RTProfileNoticeGuard:
  | {
      refresh(records?: MutationRecord[]): void;
      setEnabled(value?: boolean | string, showBlocked?: boolean): void;
      syncEnabled?(value?: boolean | string, showBlocked?: boolean): void;
      setRestoreEnabled?(value?: boolean): void;
      unavailableNotice?(): { notice: HTMLElement; anchor: Comment; state: 'deleted' | 'banned' } | null;
      resolveCommentAlert?(id: string, status: 'deleted' | 'removed' | 'blocked' | ''): boolean;
      permalinkComment?(): string;
      notFoundNotice(doc?: Document): HTMLElement | null;
      resolveBlockedNotice(username: string, confirmed: boolean): void;
      completeBlockedProfile(username: string): void;
      emptyTemplate?(): Element | null;
      settings: Promise<RTSettingsResponse> | undefined;
    }
  | undefined;

declare var RTCommunityIcons:
  | {
      color(sub: string | undefined): string | undefined;
      peek(sub: string | undefined): string | null | undefined;
      get(sub: string | undefined): Promise<string | null>;
      prime(sub: string | undefined, url: string): void;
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
  svgIcon(name: string, size?: number): SVGElement | null;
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
  track(
    node: HTMLElement,
    key: string,
    build: () => HTMLElement,
    options?: { release?: (node: HTMLElement) => void; keep?: () => boolean }
  ): void;
  observe?(node: Element): void;
  unobserve?(node: Element): void;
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

declare var RTMarkdown:
  | Readonly<{
      render(text: string): Node | null;
      decode?(text: string): string;
      fromHtml(html: string): Node | null;
      renderComment(text: string, html?: string, media?: RTMediaItem[], options?: object): Node | null;
    }>
  | undefined;
