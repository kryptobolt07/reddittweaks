/* Unified local search. Credentials and native history remain in Reddit's page world. */
(() => {
  'use strict';
  if ((globalThis.window as (Window & { credentialless?: boolean }) | undefined)?.credentialless === true)
    return;
  // Parse once, then rebuild allowed icon geometry only: no scripts, events, references or URL paints.
  type SvgPart = [string, [string, string][]];
  const safeSvgParts = new Map<string, SvgPart[]>();
  function appendSvgParts(target: Element, markup: unknown) {
    if (typeof markup !== 'string' || markup.length > 20000) return;
    let parts = safeSvgParts.get(markup);
    if (!parts) {
      const parsed = new DOMParser().parseFromString(
        '<svg xmlns="http://www.w3.org/2000/svg">' + markup + '</svg>',
        'image/svg+xml'
      );
      if (parsed.querySelector('parsererror')) return;
      const shapes = new Set(['path', 'circle', 'rect', 'ellipse', 'line', 'polyline', 'polygon']),
        numbers = new Set([
          'x',
          'y',
          'x1',
          'x2',
          'y1',
          'y2',
          'cx',
          'cy',
          'r',
          'rx',
          'ry',
          'width',
          'height',
          'stroke-width',
          'opacity'
        ]);
      parts = [];
      for (const source of parsed.documentElement.children) {
        if (!shapes.has(source.localName)) continue;
        const attrs: [string, string][] = [];
        for (const { name, value } of source.attributes) {
          const safe =
            name === 'd'
              ? /^[MmZzLlHhVvCcSsQqTtAaEe0-9.,+\-\s]+$/.test(value)
              : name === 'points'
                ? /^[0-9eE.,+\-\s]+$/.test(value)
                : numbers.has(name)
                  ? /^[+\-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+\-]?\d+)?$/.test(value)
                  : ['fill', 'stroke'].includes(name)
                    ? /^(?:none|currentColor|#[0-9a-f]{3,8})$/i.test(value)
                    : ['fill-rule', 'clip-rule'].includes(name)
                      ? /^(?:nonzero|evenodd)$/.test(value)
                      : name === 'stroke-linecap'
                        ? /^(?:butt|round|square)$/.test(value)
                        : name === 'stroke-linejoin'
                          ? /^(?:miter|round|bevel)$/.test(value)
                          : false;
          if (safe) attrs.push([name, value]);
        }
        parts.push([source.localName, attrs]);
      }
      if (safeSvgParts.size >= 64) safeSvgParts.delete(safeSvgParts.keys().next().value!);
      safeSvgParts.set(markup, parts);
    }
    for (const [tag, attrs] of parts) {
      const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [name, value] of attrs) node.setAttribute(name, value);
      target.append(node);
    }
  }
  const C = () => globalThis.RCSCore!;
  const INITIAL_MESSAGE_PAGE = 50,
    NEXT_MESSAGE_PAGE = 100,
    SAVED_READ_LIMIT = 500;
  type MakeTag<K extends string> = K extends keyof HTMLElementTagNameMap
    ? HTMLElementTagNameMap[K]
    : HTMLElement;
  const make = <K extends string>(tag: K, cls?: string, text?: string): MakeTag<K> => {
    const element = document.createElement(tag);
    if (cls) element.className = cls;
    if (text !== undefined) element.textContent = text;
    return element as MakeTag<K>;
  };
  // Radius sqrt(8² + 4²) keeps the refresh arc centered at (12,12).
  const paths: Record<string, string> = {
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
    filter: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="17" r="2"/>',
    calendar: '<rect x="4" y="5" width="16" height="16" rx="3"/><path d="M8 3v4M16 3v4M4 11h16"/>',
    sort: '<path d="M7 4v16m-3-3 3 3 3-3M14 6h6M14 11h4M14 16h2"/>',
    refresh: '<path d="M20 8a8.9443 8.9443 0 1 0 0 8M20 3v5h-5"/>',
    chevron: '<path d="m8 10 4 4 4-4"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    group:
      '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2m2-13a3 3 0 0 1 0 6m1 2a5 5 0 0 1 3 5"/>',
    unavailable: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 12-7m1 3 5 5m0-5-5 5"/>',
    history: '<path d="M4 5v5h5M4 10a8 8 0 1 1 1 7M12 7v5l3 2"/>'
  };
  const messageTypes: [string, string, string][] = [
    ['image', 'Images', 'image'],
    ['gif', 'GIFs', 'image'],
    ['link', 'Links', 'link']
  ];
  const searchOperators: [string, string, string][] = [
    ['from', 'From a person', 'user'],
    ['has', 'Contains attachments or links', 'file'],
    ['before', 'Before a date', 'calendar'],
    ['after', 'On or after a date', 'calendar']
  ];
  const booleanOperators = [
    { token: 'AND', label: 'Match both sides', insert: 'AND ', example: 'cats AND dogs' },
    { token: 'OR', label: 'Match either side', insert: 'OR ', example: 'cats OR dogs' },
    { token: 'NOT', label: 'Exclude a word or group', insert: 'NOT ', example: 'cats NOT birds' },
    { token: '( )', label: 'Group alternatives', insert: '(', example: '(cats OR dogs) NOT birds' },
    { token: '"phrase"', label: 'Match words in order', insert: '"', example: '"iced latte"' },
    { token: '-exclude', label: 'Exclude a word or phrase', insert: '-', example: 'coffee -"iced latte"' }
  ];
  Object.assign(paths, {
    unread: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/>',
    request: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m3 7 9 6 9-6"/>',
    alphabetical: '<path d="m3 17 5-12 5 12M5 13h6M16 5h5l-5 12h5"/>',
    image:
      '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m3 17 5-5 4 4 4-6 5 7"/>',
    file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Zm0 0v6h6M8 13h8M8 17h5"/>',
    link: '<path d="m10 13 4-4m-5 7-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2 0 2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0"/>',
    video: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3Z"/>',
    audio:
      '<path d="M9 17V5l11-2v12M9 9l11-2"/><ellipse cx="6" cy="17" rx="3" ry="3"/><ellipse cx="17" cy="15" rx="3" ry="3"/>'
  });
  function svg(name: string) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    el.setAttribute('viewBox', '0 0 24 24');
    el.setAttribute('width', '18');
    el.setAttribute('height', '18');
    el.setAttribute('fill', 'none');
    el.setAttribute('stroke', 'currentColor');
    el.setAttribute('stroke-width', '1.8');
    el.setAttribute('stroke-linecap', 'round');
    el.setAttribute('stroke-linejoin', 'round');
    el.setAttribute('aria-hidden', 'true');
    appendSvgParts(el, paths[name] || paths.search);
    return el;
  }
  // Deleted, banned and merely unavailable accounts share one marker: icon, name and wording come from the directory model.
  function accountMarker(state: unknown, historical = false): RCSDirectoryMarker {
    const model = globalThis.RCSDirectoryModel?.accountMarker?.(state, historical);
    return (
      model || {
        kind: 'unavailable',
        label: 'Unavailable account',
        path: paths.unavailable,
        title: 'Unavailable account' + (historical ? ' · Retained username' : ''),
        detail:
          'Unavailable account · Deleted or suspended. Does not mean blocked.' +
          (historical ? ' · Retained username' : '')
      }
    );
  }
  function markerIcon(marker: { path: string }) {
    const el = svg('unavailable');
    el.replaceChildren();
    appendSvgParts(el, marker.path);
    return el;
  }
  function filterShape(kind: string, value: string) {
    if (kind === 'has') return messageTypes.find(([type]) => type === value)?.[2] || 'file';
    if (['date', 'before', 'after'].includes(kind)) return 'calendar';
    if (kind === 'chatType') return value === 'groups' ? 'group' : 'user';
    if (kind === 'status')
      return { unread: 'unread', requests: 'request', unavailable: 'unavailable' }[value] || 'filter';
    if (kind === 'sort')
      return (
        { oldest: 'history', relevant: 'search', alphabetical: 'alphabetical', unread: 'unread' }[value] ||
        'sort'
      );
    return kind === 'from' ? 'user' : 'filter';
  }
  function appliedGlyph(shape: string) {
    const glyph = svg(shape);
    glyph.classList.add('sender-chip-icon', 'applied-filter-icon');
    return glyph;
  }
  function blockOutsideMenuActivation(
    isOpen: () => boolean,
    isInside: (path: EventTarget[]) => boolean,
    onDismiss: () => void
  ) {
    let outsidePointer: { x: number; y: number; at: number } | null = null;
    const pointer = (event: PointerEvent) => {
      outsidePointer = null;
      const path = event.composedPath();
      if (!isOpen() || isInside(path)) return;
      outsidePointer = { x: event.clientX, y: event.clientY, at: Date.now() };
      event.preventDefault();
      event.stopImmediatePropagation();
      onDismiss();
    };
    const click = (event: MouseEvent) => {
      const pending = outsidePointer;
      if (!pending) return;
      outsidePointer = null;
      if (
        event.detail === 0 ||
        Date.now() - pending.at > 900 ||
        Math.abs(event.clientX - pending.x) > 3 ||
        Math.abs(event.clientY - pending.y) > 3
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    document.addEventListener('pointerdown', pointer, true);
    document.addEventListener('click', click, true);
    return () => {
      document.removeEventListener('pointerdown', pointer, true);
      document.removeEventListener('click', click, true);
      outsidePointer = null;
    };
  }
  function button(label: string, cls: string, action: ((event: MouseEvent) => void) | null, name?: string) {
    const el = make('button', cls, label);
    el.type = 'button';
    if (name) el.prepend(svg(name));
    el.addEventListener('click', action!);
    return el;
  }
  function icon(label: string, name: string, action: ((event: MouseEvent) => void) | null) {
    const el = button('', 'icon-button', action, name);
    el.title = label;
    el.setAttribute('aria-label', label);
    return el;
  }
  function refreshButton(label: string, action: ((event: MouseEvent) => void) | null) {
    const el = icon(label, 'refresh', action),
      motion = make('span', 'refresh-motion');
    el.classList.add('rcs-refresh');
    motion.append(el.firstChild!);
    el.append(motion);
    return el;
  }
  function loadingSkeleton() {
    const list = make('div', 'skeleton-list');
    list.setAttribute('aria-label', 'Loading search results');
    list.setAttribute('role', 'status');
    const native =
      Boolean(globalThis.customElements?.get('faceplate-shimmer')) &&
      !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const shimmer = (cls: string) => {
      const el = make(
        native ? 'faceplate-shimmer' : 'span',
        cls + ' skeleton-shimmer' + (native ? '' : ' skeleton-fallback')
      );
      el.setAttribute('aria-hidden', 'true');
      if (native) el.setAttribute('shape', 'pill');
      return el;
    };
    for (let i = 0; i < 7; i++) {
      const row = make('div', 'skeleton-row'),
        copy = make('span', 'skeleton-copy');
      copy.append(shimmer('skeleton-title'), shimmer('skeleton-preview'));
      row.append(shimmer('skeleton-avatar'), copy);
      list.append(row);
    }
    return list;
  }
  function loadingMoreFooter(label: string) {
    const box = make('div', 'loading-more-footer');
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');
    const head = make('div', 'loading-more-label'),
      spin = make('span', 'loading-more-spinner'),
      text = make('span', 'loading-more-text', label);
    spin.setAttribute('aria-hidden', 'true');
    head.append(spin, text);
    box.append(head);
    const native =
      Boolean(globalThis.customElements?.get('faceplate-shimmer')) &&
      !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const shimmer = (cls: string) => {
      const el = make(
        native ? 'faceplate-shimmer' : 'span',
        cls + ' skeleton-shimmer' + (native ? '' : ' skeleton-fallback')
      );
      el.setAttribute('aria-hidden', 'true');
      if (native) el.setAttribute('shape', 'pill');
      return el;
    };
    for (let i = 0; i < 2; i++) {
      const row = make('div', 'skeleton-row skeleton-row-more'),
        copy = make('span', 'skeleton-copy'),
        top = make('span', 'skeleton-head');
      top.append(shimmer('skeleton-title'), shimmer('skeleton-time'));
      copy.append(top, shimmer('skeleton-preview'));
      row.append(shimmer('skeleton-avatar'), copy);
      box.append(row);
    }
    return box;
  }
  const aborted = Symbol('superseded search'),
    changedSnapshot = Symbol('changed search snapshot');
  const savedHitKey = (record: RCSMessageRecord | null | undefined) =>
    record && record.roomId + '\0' + record.id;
  const timestamp = (record: { timestamp?: number | string | null } | null | undefined) =>
    typeof record?.timestamp === 'number' ? record.timestamp : Date.parse(record?.timestamp || '') || 0;
  const parseSeqNum = (value: unknown) => {
    if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : null;
    if (typeof value !== 'string' || !value) return null;
    const end = value.split('.').at(-1);
    const num = Number(end?.replace(/^[a-z]/i, ''));
    return end && Number.isSafeInteger(num) && num >= 0 ? num : null;
  };
  const previewBodyText = (summary: RCSMessageRecord) => {
    const text = (summary.text || '').replace(/\s+/g, ' ').trim();
    if (!text) return '';
    if (summary.attachmentType === 'video' && text === 'Video') return 'Sent a video';
    if (summary.attachmentType === 'audio' && text === 'Audio') return 'Sent an audio message';
    if (summary.attachmentType === 'file' && text === 'File') return 'Sent a file';
    if (summary.attachmentType === 'image' && text === 'Sticker') return 'Sent a sticker';
    if (summary.attachmentType === 'image' && text === 'Image')
      return summary.attachmentMime === 'image/gif' ? 'Sent a GIF' : 'Sent an image';
    return text;
  };
  interface MessagePreview {
    text?: string | null;
    timestamp?: number | string | null;
    seq?: number;
    stale?: boolean;
    authorSelf?: boolean | null;
    author?: string | null;
    groupName?: string;
    attachmentType?: string | null;
    attachmentPreview?: unknown;
    attachmentMime?: string | null;
    attachmentWidth?: number;
    attachmentHeight?: number;
  }
  interface ChatRecord {
    id: string;
    name: string;
    type?: string;
    avatar?: string;
    href?: string;
    element?: Element;
    timestamp?: number | string;
    membership?: string;
    status?: string;
    unread?: boolean;
    isUnread?: boolean;
    unreadCount?: unknown;
    lastSeq?: string;
    lastPreview?: MessagePreview;
    participantIds?: string[];
    participants?: string[];
    aliases?: string[];
    identities?: RCSDirectoryIdentity[];
    identityPending?: boolean;
    historicalName?: boolean;
    accountUnavailable?: boolean;
    accountState?: RCSAccountState;
  }
  interface TabState {
    filter: string;
    chatType: string;
    sort: string;
  }
  interface SenderChoice {
    name: string;
    avatar: string;
    token: string;
    label: string;
    help: string;
    icon?: string;
    chat?: ChatRecord;
  }
  interface SenderFilterItem {
    key?: string;
    value: string;
    token?: string;
    start?: number;
    end?: number;
  }
  interface SearchParameters {
    query: string;
    from: string;
    wholeWord: boolean;
    sort?: string;
    dates: { from?: string; to?: string };
    roomIds?: string[];
  }
  interface BackfillPlan {
    roomIds: string[] | null;
    excludeRoomIds: string[] | null;
    start: number;
    end: number;
    coverageKey: string;
    queryKey: string;
    earlyStop: boolean;
    queryCriteria: SearchParameters;
  }
  interface BackfillState {
    queryKey: string;
    coverageKey: string;
    state: string;
    reason?: string;
    label?: string;
    watermark: number;
    searchedRooms: number;
    totalRooms: number;
    inaccessibleCount: number;
    unreadableCount: number;
    requestsUsed: number;
    rateLimited: boolean;
    certifiedCount?: number;
  }
  interface VirtualItem {
    kind: string;
    key?: string;
    text?: string;
    query?: string;
    record?: ChatRecord | RCSMessageRecord | SenderChoice;
    chat?: ChatRecord;
    preview?: MessagePreview | null;
    height: number;
    offset: number;
    dayIndex: number;
    lastMessageIndex: number;
    messagePayload?: { text: string | null | undefined; preview: unknown; revision: number };
    renderKey?: string;
  }
  interface ViewportSnapshot {
    top: number;
    key?: string;
    kind?: string;
    text?: string;
    within: number;
  }
  interface RowCacheEntry {
    signature: string;
    node: HTMLElement;
    wrapper: HTMLElement;
  }
  interface SuggestionOption {
    token: string;
    label: string;
    icon?: string;
    insert?: string;
    example?: string;
    dateMode?: string;
  }
  interface RoomControlTarget {
    host: HTMLElement;
    input: HTMLInputElement;
    bar: HTMLElement;
    room: string;
    hits?: RCSMessageRecord[];
    dates?: { from?: string; to?: string };
    queryOptions?: { from?: string; wholeWord?: boolean; sort?: string };
    datePicker?: RCSDatePickerInstance | null;
    dateToggle?: HTMLButtonElement | null;
    dateChip?: HTMLElement | null;
    appliedFilters?: HTMLElement | null;
    results?: HTMLElement | null;
    status: HTMLElement;
    count?: HTMLElement | null;
    prev?: HTMLButtonElement | null;
    next?: HTMLButtonElement | null;
    active?: number;
    resultsDismissed?: boolean;
    inputPending?: boolean;
    tools?: DecoratedRoomTools;
    cancelInput?: () => void;
    flushInput?: () => void;
    ensureData: () => void;
    render: () => void;
    messageFilterCounts?: () => Record<string, number> | null;
  }
  interface DecoratedRoomTools extends UnifiedSearch {
    overlay: HTMLDivElement;
    senderChips: HTMLElement;
    filterButton: HTMLButtonElement;
    valueOptions: SenderChoice[];
    valueIndex: number;
    roomRecord: ChatRecord | undefined;
    messageFilterCounts: () => Record<string, number> | null | undefined;
    renderValueChoices: () => boolean;
    onProgrammaticInput: () => void;
    onCompStart: () => void;
    onCompEnd: () => void;
    onPaste: () => void;
    onInput: (event: InputEvent) => void;
    onKeyboard: (event: KeyboardEvent) => void;
    onOutside: (event: PointerEvent) => void;
    onDate: () => void;
    destroy: () => void;
  }
  const direct = (record: ChatRecord) => ['direct', 'reddit_titled_direct'].includes(record.type!);
  const request = (record: ChatRecord) =>
    record.membership === 'invite' ||
    /request|invite|pending/i.test(record.status || '') ||
    record.type === 'request';
  const unread = (record: ChatRecord) =>
    record.unread === true || record.isUnread === true || Number(record.unreadCount) > 0;
  const self = (record: RCSMessageRecord) => record.authorSelf === true || record.author === 'You';
  interface UnifiedSearch {
    chatRowHeight(chat?: ChatRecord): number;
  }
  class UnifiedSearch {
    declare container: Element;
    declare cache: Map<string, ChatRecord>;
    declare adapter: RCSAdapterApi;
    declare kind: string;
    declare scope: string;
    declare filter: string;
    declare chatType: string;
    declare tabStates: Record<string, TabState>;
    declare from: string;
    declare sort: string;
    declare wholeWord: boolean;
    declare dates: { from?: string; to?: string };
    declare complete: boolean;
    declare loading: boolean;
    declare stoppedByUser: boolean;
    declare focused: boolean;
    declare searchDismissed: boolean;
    declare notice: string;
    declare query: string;
    declare owner: string;
    declare recent: string[];
    declare savedHits: RCSMessageRecord[];
    declare savedTotal: number;
    declare savedRooms: number;
    declare savedComplete: boolean;
    declare hasMore: boolean;
    declare searching: boolean;
    declare dirty: boolean;
    declare destroyed: boolean;
    declare suspended?: boolean;
    declare generation: number;
    declare active: string;
    declare navigating: boolean;
    declare selectedKey: string;
    declare selectedRoomId?: string;
    declare railKey?: string;
    declare dateLabel: string;
    declare imageCache: Map<string, { source: string; element: HTMLImageElement }>;
    declare summaries: Map<string, RCSMessageSummary>;
    declare senderChoicesCache: SenderChoice[] | null;
    declare senderSelfKey?: string;
    declare items: VirtualItem[];
    declare itemsByKey?: Map<string, VirtualItem>;
    declare itemsStamp?: string;
    declare itemsRevision?: number;
    declare totalHeight: number;
    declare renderedWindow?: string;
    declare rowCache: Map<string, RowCacheEntry>;
    declare dayRows?: Map<string, HTMLElement>;
    declare messageHeights: Map<string, number>;
    declare keyHeights?: Map<string, number>;
    declare messagePayloadRevision?: number;
    declare backfillTask: RCSDataTask<Partial<BackfillState>> | null;
    declare backfillState: BackfillState | null;
    declare backfillPlanKey: string;
    declare backfillCoverageKey: string;
    declare backfillStoppedKey: string;
    declare backfillPausedKey: string;
    declare backfillDoneKey: string;
    declare backfillTarget: number;
    declare backfillGeneration: number;
    declare backfillRefreshHeads?: boolean;
    declare mediaView: RCSMediaPreviewView | null;
    declare queryState: RCSGlobalSearchQueryState;
    declare availableMediaTypes: Set<string>;
    declare host: HTMLDivElement;
    declare shadow: ShadowRoot;
    declare bar: HTMLDivElement;
    declare field: HTMLDivElement;
    declare input: HTMLInputElement;
    declare clear: HTMLButtonElement;
    declare shortcut: HTMLElement;
    declare scopeBar: HTMLDivElement;
    declare scopeButtons: Record<string, HTMLButtonElement>;
    declare scopeCounts: Record<string, HTMLElement>;
    declare controls: HTMLDivElement;
    declare controlButtons: Record<string, HTMLButtonElement>;
    declare chips: HTMLDivElement;
    declare senderChips: HTMLElement;
    declare popover: HTMLDivElement;
    declare suggestions: HTMLDivElement;
    declare suggestionIndex: number;
    declare suggestionOptions?: SuggestionOption[];
    declare suggestionsAtBoundary?: boolean;
    declare suggestionPrefix?: string;
    declare toolbar: HTMLDivElement;
    declare datePicker?: RCSDatePickerInstance | null;
    declare panel: HTMLElement;
    declare status: HTMLElement;
    declare refresh: HTMLButtonElement;
    declare retryWrites?: boolean;
    declare summaryDirty?: boolean;
    declare summaryLoading?: boolean;
    declare coverageNote: HTMLElement;
    declare results: HTMLDivElement;
    declare composing: boolean;
    declare suppressNextSuggest: boolean;
    declare suggestionDismissedPrefix: string | null;
    declare pendingNavigation?: string;
    declare senderPickerDismissed?: boolean;
    declare queryPending?: boolean;
    declare queryTimer?: ReturnType<typeof setTimeout>;
    declare captureTimer?: ReturnType<typeof setTimeout> | null;
    declare previewTimer?: ReturnType<typeof setTimeout> | null;
    declare jumpRetry?: ReturnType<typeof setTimeout> | null;
    declare keyHandler: (event: KeyboardEvent) => void;
    declare shortcutHandler: (event: KeyboardEvent) => void;
    declare outside: (event: PointerEvent) => void;
    declare menuOutsideGuard: () => void;
    declare focusOutside: (event: FocusEvent) => void;
    declare lastScrollTop?: number;
    declare lastScrollAt?: number;
    declare scrollFrame?: number;
    declare mediaFrame?: number;
    declare ensureFrame?: number;
    declare savedUnsubscribe?: () => void;
    declare contextInvalidated?: boolean;
    declare importing?: boolean;
    declare savingPending?: boolean;
    declare cacheProgress?: RCSCacheProgress | null;
    declare cacheError?: string;
    declare savingError?: string;
    declare searchError?: string;
    declare directoryStarted?: boolean;
    declare resizeObserver?: ResizeObserver;
    declare nativeStyleChange: () => void;
    declare nativeStyleQueued?: boolean;
    declare nativeThemeObserver: MutationObserver | null;
    declare mountHeader?: Element | null;
    declare cacheVersion?: number;
    declare appearanceSignature?: string;
    declare appearanceReadAt?: number;
    declare nativeAppearance?: Record<string, string>;
    declare nativeRowHeight?: number;
    declare layoutViewport?: ViewportSnapshot | null;
    declare layoutDirty?: boolean;
    declare lastListHeight?: string;
    declare lastCalendarHeight?: string;
    declare messageWidth?: number;
    declare snippetMax?: number;
    declare visibleMessageCount?: number;
    declare visiblePeopleCount?: number;
    declare savedRefreshCost?: number;
    declare positionKey?: string;
    declare positionRevision?: number;
    declare returnViewport?: ViewportSnapshot | null;
    declare resumeViewport?: ViewportSnapshot | null;
    declare pendingResumeViewport?: ViewportSnapshot | null;
    declare anchoredTop?: number;
    declare topSpacer?: HTMLDivElement | null;
    declare bottomSpacer?: HTMLDivElement | null;
    declare carriedDay?: HTMLElement | null;
    declare loadingSkeleton?: HTMLDivElement | null;
    declare peopleCountCache?: Map<string, number>;
    declare countKey?: string;
    declare appliedKey?: string;
    declare inFlightKey?: string;
    declare inFlightPositionRevision?: number;
    declare inFlightRecords?: boolean;
    declare failedKey?: string;
    declare queued?: boolean;
    declare loadingMore?: boolean;
    declare backgroundSearch?: boolean;
    declare searchRevision?: number;
    declare savedMediaCounts?: Record<string, number> | null;
    declare mediaCountKey?: string;
    declare navigationNotice?: string;
    declare navigationGeneration?: number;
    declare jumpTask?: RCSDataTask | null;
    declare stopJumpScroll?: (() => void) | null;
    declare dataTask?: { promise: Promise<RCSDirectoryRenderedRecord[]>; cancel(): void } | null;
    declare previewTried?: Set<string>;
    declare previewResults?: Map<string, string>;
    declare previewQueue?: Set<string>;
    declare previewBusy?: boolean;
    declare changedMedia?: Set<string>;
    declare emptyShownFor?: string;
    declare revealAfterMeasure?: boolean;
    declare menuName?: string;
    declare filterSection?: string;
    declare pendingDateOperator?: { kind: string; prefix: string } | null;
    declare roomOnly?: boolean;
    declare room?: string;
    declare onProgrammaticInput?: () => void;
    declare messageFilterCounts?: () => Record<string, number> | null | undefined;
    declare static decorateMessageControl: (
      control: RoomControlTarget,
      options?: { cache?: Map<string, ChatRecord>; adapter?: RCSAdapterApi }
    ) => DecoratedRoomTools;
    declare static createRefreshButton: typeof refreshButton;
    declare static createLoadingSkeleton: typeof loadingSkeleton;
    constructor(
      container: Element,
      {
        cache = new Map(),
        adapter = globalThis.RCSAdapter as unknown as RCSAdapterApi,
        version = ''
      }: { cache?: Map<string, ChatRecord>; adapter?: RCSAdapterApi; version?: string } = {}
    ) {
      Object.assign(this, {
        container,
        cache,
        adapter,
        kind: 'list',
        scope: 'people',
        filter: 'all',
        chatType: 'all',
        tabStates: {},
        from: 'all',
        sort: 'newest',
        wholeWord: false,
        dates: { from: '', to: '' },
        complete: false,
        loading: false,
        stoppedByUser: false,
        focused: false,
        searchDismissed: false,
        notice: '',
        query: '',
        owner: '',
        recent: [],
        savedHits: [],
        savedTotal: 0,
        savedRooms: 0,
        hasMore: false,
        searching: false,
        dirty: false,
        destroyed: false,
        generation: 0,
        active: '',
        navigating: false,
        selectedKey: '',
        dateLabel: '',
        imageCache: new Map(),
        summaries: new Map(),
        senderChoicesCache: null,
        items: [],
        rowCache: new Map(),
        messageHeights: new Map(),
        backfillTask: null,
        backfillState: null,
        backfillPlanKey: '',
        backfillCoverageKey: '',
        backfillStoppedKey: '',
        backfillPausedKey: '',
        backfillDoneKey: '',
        backfillTarget: 20,
        backfillGeneration: 0
      });
      this.mediaView = globalThis.RCSMediaPreview
        ? new (RCSMediaPreview as RCSMediaPreviewApi).View({
            onResize: (record) => this.mediaResized(record)
          })
        : null;
      this.queryState = new RCSGlobalSearchModel.QueryState();
      this.availableMediaTypes = new Set(['image', 'gif', 'link']);
      this.host = make('div');
      this.host.dataset.rcsUi = 'list';
      this.host.dataset.rcsVersion = version;
      this.shadow = this.host.attachShadow({ mode: 'open' });
      this.shadow.append(
        make('style', '', globalThis.RCSUnifiedStyles || ''),
        make('style', '', globalThis.RCSDatePicker?.styles || '')
      );
      this.bar = make('div', 'bar unified-search');
      this.field = make('div', 'field search-input-row');
      const searchIcon = icon('Choose search scope', 'search', () => this.open());
      searchIcon.className = 'search-icon';
      this.input = make('input');
      this.input.type = 'search';
      this.input.autocomplete = 'off';
      this.input.spellcheck = false;
      this.input.placeholder = 'Search chats';
      this.input.setAttribute('aria-label', 'Search chats and messages');
      this.input.setAttribute('aria-controls', 'rcs-unified-results');
      this.input.setAttribute('aria-describedby', 'rcs-unified-help');
      this.clear = icon('Clear search', 'close', () => this.clearQuery());
      this.clear.hidden = true;
      this.shortcut = make('kbd', 'search-shortcut', '/');
      this.field.append(searchIcon, this.input, this.clear, this.shortcut);
      const help = make(
        'span',
        'sr-only',
        'Search saved chats and messages. Use AND, OR, NOT, parentheses, a quoted phrase or from:me; Search tips are in Filters; the calendar filters message dates. Arrow keys navigate, Enter opens, Escape closes search.'
      );
      help.id = 'rcs-unified-help';
      this.scopeBar = make('div', 'scope scope-tabs');
      this.scopeBar.setAttribute('role', 'tablist');
      this.scopeBar.setAttribute('aria-label', 'Search scope');
      this.scopeButtons = {};
      this.scopeCounts = {};
      for (const [value, label] of [
        ['people', 'People'],
        ['all', 'All'],
        ['messages', 'Messages']
      ]) {
        const el = button('', 'scope-tab', () => this.setScope(value));
        el.append(make('span', 'scope-label', label));
        if (value !== 'all') {
          const count = make('small', 'scope-count');
          count.setAttribute('aria-hidden', 'true');
          el.append(count);
          this.scopeCounts[value] = count;
        }
        el.dataset.scope = value;
        el.setAttribute('role', 'tab');
        this.scopeButtons[value] = el;
        this.scopeBar.append(el);
      }
      this.controls = make('div', 'search-controls');
      this.controlButtons = {};
      for (const [name, label, shape] of [
        ['filter', 'Search filters', 'filter'],
        ['date', 'Filter messages by date', 'calendar']
      ]) {
        const el = icon(label, shape, () => (name === 'date' ? this.toggleDate() : this.showMenu(name)));
        el.className = 'control-pill ' + (name === 'date' ? 'date-icon' : 'filter-icon');
        el.dataset.control = name;
        el.setAttribute('aria-haspopup', name === 'date' ? 'dialog' : 'menu');
        el.setAttribute('aria-expanded', 'false');
        this.controlButtons[name] = el;
        this.controls.append(el);
      }
      this.chips = make('div', 'global-filter-rail active-filters');
      this.chips.hidden = true;
      this.chips.tabIndex = 0;
      this.chips.setAttribute('aria-label', 'Applied filters');
      this.senderChips = this.chips;
      this.popover = make('div', 'popover menu-popover');
      this.popover.hidden = true;
      this.suggestions = make('div', 'popover operator-suggestions');
      this.suggestions.id = 'rcs-operator-suggestions';
      this.suggestions.hidden = true;
      this.suggestions.setAttribute('role', 'listbox');
      this.suggestions.setAttribute('aria-label', 'Search operators and senders');
      this.suggestionIndex = -1;
      this.field.append(this.controls);
      this.toolbar = make('div', 'search-toolbar');
      this.toolbar.append(this.field);
      this.bar.append(this.toolbar, help, this.scopeBar, this.chips, this.popover, this.suggestions);
      if (globalThis.RCSDatePicker) {
        this.datePicker = new RCSDatePicker!({
          getAnchor: () => this.controlButtons.date.getBoundingClientRect(),
          getBounds: () => {
            const rect = this.container.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
          },
          onChange: (dates, label, selection) => {
            if (this.completeDateOperator(selection)) return;
            this.dates = dates;
            this.dateLabel = label;
            this.invalidate();
          },
          onClose: (restore) => {
            this.controlButtons.date.setAttribute('aria-expanded', 'false');
            if (restore) this.controlButtons.date.focus({ preventScroll: true });
          }
        });
        this.bar.append(this.datePicker.element);
      }
      this.panel = make('section', 'panel');
      this.panel.hidden = true;
      this.panel.setAttribute('aria-label', 'Chat and saved message search');
      const statusBar = make('div', 'results-status');
      this.status = make('span', 'status');
      this.status.setAttribute('role', 'status');
      this.status.setAttribute('aria-live', 'polite');
      this.refresh = refreshButton('Refresh saved results', () => {
        this.retryWrites = true;
        this.dirty = true;
        this.summaryDirty = true;
        this.stopBackfill(false);
        this.backfillDoneKey = this.backfillPausedKey = this.backfillStoppedKey = '';
        this.backfillRefreshHeads = true;
        this.loadSummaries();
        if (!this.searchingMode() || this.scope === 'people') this.ensureData(true);
        this.invalidate();
      });
      this.coverageNote = make('span', 'coverage-note');
      this.coverageNote.hidden = true;
      this.coverageNote.textContent = 'Partial history';
      this.coverageNote.title = 'Saved messages only: some conversation history may be missing.';
      statusBar.append(this.status, this.coverageNote, this.refresh);
      this.results = make('div', 'results results-viewport');
      this.results.id = 'rcs-unified-results';
      this.results.setAttribute('aria-label', 'Search results');
      this.results.tabIndex = -1;
      this.panel.append(statusBar, this.results);
      this.shadow.append(this.bar, this.panel);
      this.composing = false;
      this.suppressNextSuggest = false;
      this.suggestionDismissedPrefix = null;
      this.input.addEventListener('compositionstart', () => {
        this.composing = true;
        this.closeSuggestions();
      });
      this.input.addEventListener('compositionend', () => {
        this.composing = false;
      });
      this.input.addEventListener('paste', () => {
        this.suppressNextSuggest = true;
      });
      this.input.addEventListener('input', (event) => {
        if (this.searchDismissed) {
          this.searchDismissed = false;
          delete this.chips.dataset.filters;
        }
        this.pendingNavigation = '';
        this.senderPickerDismissed = false;
        this.queryPending = true;
        this.input.value = this.queryState.ingestDraft(this.input.value);
        this.query = this.queryValue();
        this.resetSearchPosition();
        this.active = '';
        this.input.removeAttribute('aria-activedescendant');
        clearTimeout(this.queryTimer);
        this.panel.hidden = !this.shouldShowResults();
        this.updateTypingControls();
        const suppress = Boolean(
          this.composing ||
            event?.isComposing ||
            this.suppressNextSuggest ||
            (typeof event?.inputType === 'string' &&
              /^(?:delete|insertFromPaste|insertFromDrop|history)/.test(event.inputType))
        );
        this.suppressNextSuggest = false;
        if (suppress) this.closeSuggestions();
        else this.suggest();
        this.queryTimer = setTimeout(() => {
          this.queryPending = false;
          this.invalidate();
        }, 180);
      });
      this.input.addEventListener('click', () => {
        this.senderPickerDismissed = false;
        this.focused = true;
        this.open(false);
      });
      this.input.addEventListener('focus', () => {
        this.senderPickerDismissed = false;
        this.focused = true;
        this.open(false);
      });
      this.keyHandler = (event) => this.onKey(event);
      this.shadow.addEventListener('keydown', this.keyHandler as EventListener, true);
      this.shortcutHandler = (event) => {
        if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
        const path = event.composedPath(),
          target = path[0];
        if (
          path.some((node) =>
            (node as Element).matches?.(
              'input,textarea,select,[contenteditable]:not([contenteditable="false"])'
            )
          ) ||
          !this.adapter.visible?.(this.container)
        )
          return;
        if (
          !path.includes(this.container) &&
          !this.adapter.chatRoots?.().some((root) => root.contains?.(target as Node))
        )
          return;
        event.preventDefault();
        this.open();
      };
      document.addEventListener('keydown', this.shortcutHandler);
      this.outside = (event) => {
        const path = event.composedPath(),
          inPicker =
            path.includes(this.input) ||
            path.includes(this.field) ||
            path.includes(this.suggestions) ||
            path.includes(this.popover) ||
            path.includes(this.chips) ||
            path.includes(this.results);
        if (!inPicker && this.editingSender()) {
          this.senderPickerDismissed = true;
          this.panel.hidden = true;
          this.dismissSuggestions();
        }
        if (!path.includes(this.host)) {
          this.clearResultFocus();
          if (!this.suggestions.hidden) this.dismissSuggestions();
          this.closeMenu();
          if (this.datePicker?.open) this.datePicker.close(false);
          if (!this.inChatList(path)) this.dismissBrowse();
        }
      };
      document.addEventListener('pointerdown', this.outside);
      this.menuOutsideGuard = blockOutsideMenuActivation(
        () => !this.popover.hidden || Boolean(this.datePicker?.open),
        (path) => path.includes(this.popover) || path.includes(this.datePicker?.element!),
        () => {
          this.closeMenu();
          if (!this.suggestions.hidden) this.dismissSuggestions();
          if (this.datePicker?.open) this.datePicker.close(false);
        }
      );
      this.focusOutside = (event) => {
        const path = event.composedPath();
        if (!path.includes(this.host)) {
          this.clearResultFocus();
          if (!this.input.value.trim() && !this.inChatList(path)) this.dismissBrowse();
        }
      };
      document.addEventListener('focusin', this.focusOutside);
      this.results.addEventListener(
        'scroll',
        () => {
          if (this.suspended || this.destroyed) return;
          this.lastScrollTop = this.results.scrollTop;
          this.lastScrollAt = Date.now();
          if (this.scrollFrame) return;
          this.scrollFrame = requestAnimationFrame(() => {
            this.scrollFrame = 0;
            this.renderWindow();
            this.checkScrollLoad();
          });
        },
        { passive: true }
      );
      this.results.addEventListener(
        'wheel',
        (event) => {
          if (
            event.deltaY > 0 &&
            this.results.scrollTop + this.results.clientHeight >= this.totalHeight - 300
          ) {
            if (this.hasMore) this.searchSaved(true);
            else this.maybeLoadOlderOnScroll();
          }
        },
        { passive: true }
      );
      this.savedUnsubscribe = globalThis.RCSMessages?.subscribe((value) => {
        if (value?.contextInvalidated) {
          this.contextInvalidated = true;
          this.importing = this.savingPending = false;
          this.notice = value.error!;
          this.pendingNavigation = '';
          clearTimeout(this.captureTimer!);
          this.captureTimer = null;
          this.stopBackfill(false);
          this.updateControls();
          return;
        }
        if (value?.chatSearchEnabled === false) {
          this.stopBackfill(false);
          this.updateControls();
          return;
        }
        if (value?.owner && this.owner && value.owner !== this.owner && value.statusOnly) return;
        if (value?.importing !== undefined) this.importing = value.importing;
        if (value?.cacheProgress !== undefined) this.cacheProgress = value.cacheProgress;
        if (value?.cacheError !== undefined) this.cacheError = value.cacheError;
        if (value?.savingPending !== undefined) this.savingPending = value.savingPending;
        if (value?.statusOnly) {
          this.updateControls();
          return;
        }
        if (
          value?.owner &&
          ((this.owner && value.owner !== this.owner) ||
            (globalThis.RCSDirectory?.getOwner?.() && globalThis.RCSDirectory.getOwner() !== value.owner))
        ) {
          this.cache.clear();
          this.input.value = this.query = '';
          this.resetSaved();
          this.directoryStarted = false;
          this.stoppedByUser = false;
          this.render();
        } else if (value?.cleared) {
          this.recent = [];
          this.resetSaved();
          this.render();
        }
        this.summaryDirty = true;
        const filterRoomIds = this.parameters().roomIds;
        if (
          !value?.coverageChanged &&
          filterRoomIds &&
          Array.isArray(value?.roomIds) &&
          value.roomIds.length &&
          !value.roomIds.some((id) => filterRoomIds.includes(id))
        ) {
          if (this.shouldLoadSummaries()) this.loadSummaries();
          return;
        }
        this.dirty = true;
        this.scheduleSavedRefresh();
      });
      if (globalThis.ResizeObserver) {
        this.resizeObserver = new ResizeObserver(() => {
          if (this.destroyed || this.suspended) return;
          if (this.host.hidden && this.adapter.visible(this.container)) {
            this.sync();
            return;
          }
          this.updateLayout(true);
          this.makeItems();
          this.renderWindow();
        });
        this.resizeObserver.observe(container);
      }
      this.nativeStyleChange = () => {
        if (this.destroyed || this.suspended || this.nativeStyleQueued) return;
        this.nativeStyleQueued = true;
        queueMicrotask(() => {
          this.nativeStyleQueued = false;
          if (this.destroyed || this.suspended) return;
          this.updateLayout(true);
          this.makeItems();
          this.renderWindow();
        });
      };
      document.fonts?.addEventListener?.('loadingdone', this.nativeStyleChange);
      this.nativeThemeObserver = globalThis.MutationObserver
        ? new MutationObserver(this.nativeStyleChange)
        : null;
      this.nativeThemeObserver?.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class', 'style']
      });
      if (document.body)
        this.nativeThemeObserver?.observe(document.body, {
          attributes: true,
          attributeFilter: ['class', 'style']
        });
      this.sync();
      this.render();
      this.loadSummaries();
    }
    // Capture before native routing can hide the list and reset its scrollTop.
    // Anchor by stable result ID so native catch-up does not move the viewport.
    resetSearchPosition() {
      const key = JSON.stringify([
        this.scope,
        this.queryValue().trim(),
        this.filter,
        this.chatType,
        this.from,
        this.sort,
        this.wholeWord,
        this.dates
      ]);
      if (key === this.positionKey) return;
      this.cancelJump();
      this.positionKey = key;
      this.positionRevision = (this.positionRevision || 0) + 1;
      this.returnViewport = this.resumeViewport = this.pendingResumeViewport = null;
      this.anchoredTop = undefined;
      this.results.scrollTop = this.lastScrollTop = 0;
      this.active = '';
      this.navigating = false;
      this.input.removeAttribute('aria-activedescendant');
      this.renderedWindow = '';
    }
    captureViewport() {
      const top = this.results.scrollTop,
        item = this.items.find((item) => item.offset + item.height > top);
      return {
        top,
        key: item?.key,
        kind: item?.kind,
        text: item?.text,
        within: item ? top - item.offset : 0
      };
    }
    restoreViewport(viewport: ViewportSnapshot | null | undefined) {
      if (!viewport) return;
      const item = this.items.find((item) =>
        viewport.key ? item.key === viewport.key : item.kind === viewport.kind && item.text === viewport.text
      );
      const top = Math.max(0, item ? item.offset + viewport.within : viewport.top);
      this.renderedWindow = '';
      this.renderWindow(false, top);
    }
    releaseResultWindow() {
      this.items = [];
      this.itemsByKey?.clear();
      this.itemsStamp = this.renderedWindow = '';
      this.anchoredTop = undefined;
      this.totalHeight = 0;
      this.rowCache.clear();
      this.imageCache.clear();
      this.dayRows?.clear();
      this.topSpacer = this.bottomSpacer = this.carriedDay = this.loadingSkeleton = null;
      this.mediaView?.clear();
      this.results.replaceChildren();
    }
    suspend() {
      if (this.suspended) return;
      this.resumeViewport = this.returnViewport || {
        ...this.captureViewport(),
        top: this.lastScrollTop ?? this.results.scrollTop
      };
      this.suspended = true;
      clearTimeout(this.captureTimer!);
      this.captureTimer = null;
      clearTimeout(this.queryTimer);
      this.queryPending = false;
      cancelAnimationFrame(this.scrollFrame!);
      this.scrollFrame = 0;
      cancelAnimationFrame(this.mediaFrame!);
      this.mediaFrame = 0;
      this.changedMedia?.clear();
      this.closeSuggestions();
      this.closeMenu();
      this.datePicker?.close(false);
      globalThis.RCSFilterRail?.release?.(this.chips);
      this.releaseResultWindow();
    }
    resume(container = this.container) {
      const viewport = this.resumeViewport;
      this.adapter.releaseSearchLayer?.(this.host);
      this.resizeObserver?.unobserve(this.container);
      this.container = container;
      this.resizeObserver?.observe(container);
      this.suspended = false;
      delete this.chips.dataset.filters;
      this.appearanceSignature = '';
      this.pendingResumeViewport = viewport;
      this.sync();
      if (this.summaryDirty && this.shouldLoadSummaries()) this.loadSummaries();
      if (this.dirty && this.shouldSearchMessages()) {
        clearTimeout(this.captureTimer!);
        this.captureTimer = null;
        this.searchSaved();
      }
      this.resumeViewport = null;
      this.returnViewport = null;
    }
    open(focus = true) {
      if (this.searchDismissed) {
        this.searchDismissed = false;
        delete this.chips.dataset.filters;
      }
      this.panel.hidden = !this.shouldShowResults();
      this.bar.hidden = false;
      this.focused = true;
      this.updateControls();
      if (focus) this.input.focus({ preventScroll: true });
      this.render();
    }
    dismissSearch() {
      this.cancelJump();
      this.searchDismissed = true;
      this.focused = false;
      this.pendingNavigation = '';
      clearTimeout(this.queryTimer);
      this.queryPending = false;
      this.stopBackfill(false);
      this.panel.hidden = true;
      this.closeSuggestions();
      this.closeMenu();
      this.datePicker?.close(false);
      this.clearResultFocus();
      this.setItems([]);
      this.renderWindow();
      this.updateControls();
      this.chips.hidden = true;
      globalThis.RCSFilterRail?.release?.(this.chips);
      (this.shadow.activeElement as HTMLElement | null)?.blur();
    }
    clearResultFocus() {
      if (!this.active) return;
      this.active = '';
      this.navigating = false;
      this.input.removeAttribute('aria-activedescendant');
      this.renderWindow();
    }
    // Picking a conversation in the same chat list keeps an opened search bar open (its scope row stays); only a
    // click or focus elsewhere closes it.
    inChatList(path: EventTarget[]) {
      return Boolean(this.container) && path.includes(this.container);
    }
    dismissBrowse() {
      if (this.input.value.trim() || this.searchingMode() || this.filtersActive()) return;
      this.focused = false;
      this.panel.hidden = true;
      this.closeSuggestions();
      this.closeMenu();
      if (this.datePicker?.open) this.datePicker.close(false);
      this.updateControls();
    }
    sync() {
      if (this.destroyed || this.suspended) return;
      let changed = false;
      const point = this.adapter.mountPoint(this.container, 'rs-room-list-header');
      if (point.header !== this.mountHeader) {
        if (this.mountHeader) this.resizeObserver?.unobserve(this.mountHeader);
        this.mountHeader = point.header;
        if (this.mountHeader) this.resizeObserver?.observe(this.mountHeader);
        changed = true;
      }
      const nextHidden = point.ready === false;
      if (this.host.hidden !== nextHidden) {
        this.host.hidden = nextHidden;
        changed = true;
      }
      if (
        (point.before as ChildNode | null) !== this.host &&
        (this.host.parentNode !== point.parent || this.host.nextSibling !== point.before)
      ) {
        const savedScroll = this.results.scrollTop || this.lastScrollTop || 0;
        point.parent.insertBefore(this.host, point.before);
        if (savedScroll > 0 && !this.pendingResumeViewport && this.results.scrollTop !== savedScroll)
          this.results.scrollTop = savedScroll;
        changed = true;
      }
      this.adapter.syncSearchLayer?.(this.container, this.host, 'rs-room-list-header, rs-rooms-nav-filter');
      if (point.ready === false) return;
      this.updateLayout();
      if (!(globalThis.RCSDirectory as RCSDirectorySearchApi | undefined)?.getStartup?.().pending) {
        let selected = '';
        for (const row of this.adapter.queryAll?.(this.adapter.selectors.row, this.container) || []) {
          const entry = this.adapter.conversation(row);
          if (entry.id && entry.name) {
            const old = this.cache.get(entry.id),
              name = old?.participantIds?.length || old?.historicalName ? old.name : entry.name,
              avatar = old?.avatar || entry.avatar || '';
            if (!old || old.name !== name || old.avatar !== avatar) this.senderChoicesCache = null;
            if (
              !old ||
              old.name !== name ||
              old.avatar !== avatar ||
              old.href !== entry.href ||
              (this.adapter.conversationNode?.(old) || old.element) !== entry.element
            ) {
              this.cache.set(entry.id, {
                ...old,
                ...(this.adapter.retainConversation?.(entry) || entry),
                name,
                avatar
              });
              this.cacheVersion = (this.cacheVersion || 0) + 1;
              changed = true;
            }
            if (
              row.matches?.(
                '[selected],[aria-selected="true"],[aria-current="page"],[data-selected="true"],[data-active="true"]'
              ) ||
              (row as { selected?: boolean }).selected === true
            )
              selected = entry.id;
          }
        }
        if (!selected) {
          for (const root of this.adapter.chatRoots?.() || [])
            for (const room of root.querySelectorAll?.(this.adapter.selectors.room) || []) {
              const id = this.adapter.roomKey(room);
              if (this.cache.has(id) && this.adapter.visible(room)) selected = id;
            }
        }
        if (selected && selected !== this.selectedRoomId) {
          this.selectedRoomId = selected;
          this.renderedWindow = '';
          this.renderWindow();
        }
      }
      if (
        !this.queryPending &&
        this.shadow.activeElement !== this.input &&
        (changed || !this.panel.hidden || !this.directoryStarted)
      )
        this.render();
      if (this.pendingResumeViewport && (point as RCSAdapterMountPoint).ready !== false) {
        const viewport = this.pendingResumeViewport;
        this.pendingResumeViewport = null;
        this.makeItems();
        this.restoreViewport(viewport);
      }
    }
    syncNativeAppearance(force = false) {
      if (!this.adapter.chatListMetrics) return;
      const now = Date.now();
      if (!force && this.appearanceSignature && now - this.appearanceReadAt! < 250) return;
      this.appearanceReadAt = now;
      const metrics = this.adapter.chatListMetrics(this.container);
      if (!metrics) return;
      const signature = JSON.stringify(metrics);
      if (signature === this.appearanceSignature) return;
      for (const key of Object.keys(this.nativeAppearance || {}))
        if (!(key in metrics)) this.host.style.removeProperty(key);
      for (const [key, value] of Object.entries(metrics)) this.host.style.setProperty(key, value);
      // Colours never change a row's height: only sizes, fonts and spacing discard the measured heights. Font loads and
      // theme changes (opening a room loads fonts) re-read these metrics; they used to blank the signature first, so
      // every one cleared all heights and the list jumped and kept correcting itself while scrolling.
      const geometry = (values: Record<string, string> | undefined) =>
        JSON.stringify(Object.entries(values || {}).filter(([key]) => !/-color$/.test(key)));
      const resized = geometry(metrics) !== geometry(this.nativeAppearance);
      this.nativeAppearance = metrics;
      this.appearanceSignature = signature;
      this.nativeRowHeight = parseFloat(metrics['--rcs-row-min-height']) || 64;
      if (resized) this.invalidateHeights();
    }
    // Measured heights are about to be replaced by estimates: keep the row on screen where it is (restored in updateLayout).
    invalidateHeights() {
      if (!this.layoutViewport && this.items?.length && this.panel && !this.panel.hidden)
        this.layoutViewport = this.captureViewport();
      this.messageHeights.clear();
      this.keyHeights?.clear();
      this.itemsStamp = '';
      this.renderedWindow = '';
    }
    updateLayout(force = false) {
      if (this.queryPending) {
        this.layoutDirty = true;
        return;
      }
      this.layoutDirty = false;
      this.syncNativeAppearance(
        force
      ); /* The list's bar keeps Reddit's standard 52 px toolbar: the open conversation's header height varies per chat, and following it squeezed this bar on every switch. */
      this.host.style.removeProperty('--rcs-native-header-height');
      const containerRect = this.container.getBoundingClientRect(),
        available = containerRect.bottom - this.host.getBoundingClientRect().bottom,
        listHeight = `${available > 50 ? available : 320}px`,
        calendarHeight = `${Math.max(180, available > 50 ? available - 8 : 312)}px`;
      if (this.lastListHeight !== listHeight) {
        this.lastListHeight = listHeight;
        this.host.style.setProperty('--rcs-list-height', listHeight);
      }
      if (this.lastCalendarHeight !== calendarHeight) {
        this.lastCalendarHeight = calendarHeight;
        this.host.style.setProperty('--rcs-calendar-height', calendarHeight);
      }
      let compact = false;
      for (
        let current: Element | null = this.container;
        current;
        current = current.parentElement || current.getRootNode?.().host!
      ) {
        if (
          current.id === 'resizable' ||
          current.shadowRoot?.querySelector('#resizable,button[aria-label="Maximize chat view"]')
        )
          compact = true;
      }
      this.host.toggleAttribute('data-rcs-compact', compact);
      this.positionMenu();
      const width = containerRect.width || 280;
      if (this.messageWidth !== width) {
        this.messageWidth = width;
        this.invalidateHeights();
      }
      this.snippetMax = Math.max(48, Math.min(220, Math.floor((width - 100) / 6) * 3 - 8));
      if (this.itemsStamp === '' && this.items.length) {
        this.makeItems();
        this.renderWindow();
      }
      const viewport = this.layoutViewport;
      this.layoutViewport = null;
      if (viewport && this.items.length) this.restoreViewport(viewport);
    }
    queryValue() {
      return this.queryState ? this.queryState.query(this.input.value) : this.input.value;
    }
    editingSender() {
      return this.input.value.match(/(^|[\s(])from:(?:"([^"]*)|([^\s"]*))$/i);
    }
    shouldShowResults() {
      if (this.searchDismissed) return false;
      if (this.senderPickerDismissed && this.editingSender()) return false;
      return Boolean(
        this.valuePicker() ||
          this.input.value.trim() ||
          this.scope === 'messages' ||
          this.filter !== 'all' ||
          (this.chatType && this.chatType !== 'all') ||
          (this.scope === 'all' && (this.queryState.filters.length || this.dates.from || this.dates.to))
      );
    }
    shouldSearchMessages() {
      if (this.searchDismissed || this.suspended) return false;
      return Boolean(
        this.input.value.trim() ||
          this.scope === 'messages' ||
          this.filter !== 'all' ||
          (this.chatType && this.chatType !== 'all') ||
          this.queryState.filters.length ||
          this.dates.from ||
          this.dates.to
      );
    }
    clearQuery() {
      this.pendingNavigation = '';
      this.suggestionDismissedPrefix = null;
      this.closeSuggestions();
      clearTimeout(this.queryTimer);
      this.queryPending = false;
      this.input.value = this.query = '';
      this.senderPickerDismissed = false;
      this.active = '';
      this.input.removeAttribute('aria-activedescendant');
      this.invalidate();
      this.input.focus({ preventScroll: true });
    }
    shouldLoadSummaries() {
      return !(
        (this.scope === 'messages' && !this.valuePicker()) ||
        (this.backfillTask && this.scope === 'all' && this.searchingMode())
      );
    }
    scheduleSavedRefresh() {
      if (this.contextInvalidated || this.destroyed || this.suspended || this.captureTimer) return;
      const waitingForMatch = Boolean(this.backfillTask && !this.visibleMessageCount);
      // Give long cold searches breathing room if commits keep arriving faster than the index can answer.
      const delay = Math.max(waitingForMatch ? 250 : 750, Math.min(1500, this.savedRefreshCost || 0));
      this.captureTimer = setTimeout(() => {
        this.captureTimer = null;
        if (this.destroyed) return;
        if (
          this.queryPending ||
          this.searching ||
          (!waitingForMatch && Date.now() - (this.lastScrollAt || 0) < 250)
        ) {
          this.scheduleSavedRefresh();
          return;
        }
        this.senderChoicesCache = null;
        if (this.senderChips) this.senderChips.dataset.senders = '';
        if (this.shouldLoadSummaries()) this.loadSummaries();
        this.searchSaved();
      }, delay);
    }
    invalidate() {
      clearTimeout(this.queryTimer);
      this.queryPending = false;
      clearTimeout(this.captureTimer!);
      this.captureTimer = null;
      this.active = '';
      this.input.removeAttribute('aria-activedescendant');
      this.panel.hidden = !this.shouldShowResults();
      this.resetSearchPosition();
      this.render();
    }
    setScope(value: string) {
      clearTimeout(this.queryTimer);
      this.queryPending = false;
      this.pendingNavigation = '';
      this.tabStates ||= {};
      this.tabStates[this.scope] = { filter: this.filter, chatType: this.chatType || 'all', sort: this.sort };
      Object.assign(this, this.tabStates[value] || { filter: 'all', chatType: 'all', sort: 'newest' });
      this.scope = value;
      this.resetSearchPosition();
      this.active = '';
      this.panel.hidden = !this.shouldShowResults();
      this.closeMenu();
      this.closeSuggestions();
      if (value === 'people') {
        this.datePicker?.close(false);
        this.stopBackfill(false);
      }
      this.render();
      if (this.summaryDirty && this.shouldLoadSummaries()) this.loadSummaries();
    }
    messageScope() {
      return this.scope !== 'people';
    }
    chatScope() {
      return !this.roomOnly && this.scope !== 'messages';
    }
    effectiveSort() {
      return !this.messageScope() && this.sort === 'relevant' ? 'newest' : this.sort;
    }
    filterIsActive() {
      return this.filterCount() > 0;
    }
    // Sender, attachment and date filters belong to Messages and All; on People they neither apply nor count.
    filtersActive() {
      return Boolean(
        this.effectiveSort() !== 'newest' ||
          this.filter !== 'all' ||
          (this.chatType && this.chatType !== 'all') ||
          (this.messageScope() &&
            (this.from !== 'all' || this.queryState?.filters.length || this.dates?.from || this.dates?.to))
      );
    }
    searchingMode() {
      return Boolean(
        this.queryValue().trim() || this.scope === 'messages' || this.dates?.from || this.dates?.to
      );
    }
    roomAllowed(record: ChatRecord) {
      return RCSGlobalSearchModel.roomAllowed(record, {
        chatType: ['groups', 'direct'].includes(this.filter) ? this.filter : this.chatType || 'all',
        status: ['groups', 'direct'].includes(this.filter) ? 'all' : this.filter
      });
    }
    valuePicker() {
      if (this.senderPickerDismissed || !this.messageScope()) return null;
      const parsed = C().parseQuery(this.input.value);
      if (!parsed.invalid && (parsed.hasOperators || parsed.explicitBoolean)) return null;
      if (
        parsed.invalid &&
        parsed.errors.some(
          (error) =>
            ![
              'Add a value after from:',
              'Add a sender after from:',
              'Close the group with )',
              'Close the quoted phrase with "'
            ].includes(error)
        )
      )
        return null;
      const match = this.editingSender();
      return match
        ? { operator: 'from', prefix: match[2] ?? match[3] ?? '', start: match.index, space: match[1] }
        : null;
    }
    valueChoices() {
      const picker = this.valuePicker();
      if (!picker) return [];
      const selected = new Set(this.senderFilters().map((item) => C().normalize(item.value))),
        matches = C().prepareQuery(picker.prefix, { shortTermsWholeWord: false });
      return this.senderChoices()
        .filter(
          (choice) =>
            !selected.has(C().normalize(choice.name)) &&
            matches({
              text: [
                choice.name,
                choice.name === 'me' ? 'You' : choice.name === 'them' ? 'Other people' : '',
                ...(choice.chat?.aliases || []),
                ...(choice.chat?.participants || []),
                ...(choice.chat?.accountUnavailable
                  ? [
                      choice.chat.accountState === 'banned'
                        ? 'banned suspended unavailable retained username'
                        : 'deleted unavailable retained username'
                    ]
                  : [])
              ].join(' ')
            })
        )
        .map((choice) => ({
          ...choice,
          name: choice.name === 'me' ? 'You' : choice.name === 'them' ? 'Other people' : choice.name
        }));
    }

    setQuery(value: string) {
      this.queryPending = true;
      this.senderPickerDismissed = false;
      this.input.value = value;
      this.input.focus({ preventScroll: true });
      this.input.dispatchEvent(new Event('input', { bubbles: true }));
      if (this.onProgrammaticInput) this.onProgrammaticInput();
      else this.invalidate();
    }
    insertOperator(token: string) {
      this.closeMenu();
      this.closeSuggestions();
      const query = this.input.value.trimEnd();
      this.setQuery((query ? query + ' ' : '') + token + (token.endsWith(':') ? '' : ' '));
    }
    setMessageType(token: string) {
      if (this.queryState) {
        const value = token.slice(4),
          key = 'has:' + value;
        if (this.queryState.filters.some((filter) => filter.key === key)) this.queryState.remove(key);
        else this.queryState.apply('has', value);
        this.closeMenu();
        this.invalidate();
        this.input.focus({ preventScroll: true });
        return;
      }
      const active = this.input.value.toLowerCase().includes(token),
        query = this.input.value.replace(/\bhas:(?:image|file)\b/gi, '').trim();
      this.closeMenu();
      this.setQuery(query + (active ? ' ' : (query ? ' ' : '') + token + ' '));
    }
    selectValue(choice: SenderChoice) {
      const picker = this.valuePicker();
      if (!picker) return;
      this.closeSuggestions();
      if (
        this.queryState &&
        !C().parseQuery(this.input.value).hasOperators &&
        !C().parseQuery(this.input.value).explicitBoolean
      ) {
        this.queryState.apply('from', choice.token.slice(5));
        this.setQuery(this.input.value.slice(0, picker.start).trimEnd());
      } else this.setQuery(this.input.value.slice(0, picker.start!) + picker.space + choice.token + ' ');
    }
    senderFilters(): SenderFilterItem[] {
      if (this.queryState) return this.queryState.filters.filter((item) => item.kind === 'from');
      const pending = this.valuePicker(),
        out: SenderFilterItem[] = [];
      for (const match of this.input.value.matchAll(/(^|\s)from:("[^"]+"|[^\s]+)/gi)) {
        if (pending && pending.start === match.index) continue;
        out.push({
          value: match[2].replace(/^"|"$/g, ''),
          start: match.index,
          end: match.index! + match[0].length
        });
      }
      return out;
    }
    removeSender(item: SenderFilterItem | undefined) {
      if (this.queryState) {
        this.queryState.remove(item!.key!);
        this.invalidate();
        this.input.focus({ preventScroll: true });
        return;
      }
      const before = this.input.value.slice(0, item!.start).trimEnd(),
        after = this.input.value.slice(item!.end).trimStart();
      this.setQuery(before + (before && after ? ' ' : '') + after + ' ');
    }
    renderSenderChips(container: HTMLElement) {
      const senders = this.senderFilters(),
        choices = this.senderChoices(),
        signature = JSON.stringify([
          senders,
          choices
            .filter((choice) =>
              senders.some((item) => C().normalize(item.value) === C().normalize(choice.name))
            )
            .map((choice) => [choice.name, choice.avatar])
        ]);
      if (container.dataset.senders === signature) return;
      container.dataset.senders = signature;
      container.replaceChildren();
      for (const item of senders) {
        const value = C().normalize(item.value),
          identity = this.senderChoices().find((choice) => C().normalize(choice.name) === value),
          chip = make('span', 'sender-chip');
        chip.setAttribute('aria-label', 'Messages from ' + item.value);
        if (!identity?.avatar) {
          const glyph = svg('user');
          glyph.classList.add('sender-chip-icon');
          chip.append(glyph);
        }
        if (identity?.avatar) {
          const avatar = this.avatar(identity, 'sender-chip:' + value);
          avatar.className = 'sender-chip-avatar';
          chip.append(avatar);
        }
        chip.append(
          make(
            'span',
            'sender-chip-value',
            value === 'me' ? 'You' : value === 'them' ? 'Other people' : identity?.name || item.value
          ),
          icon('Remove sender ' + item.value, 'close', () => this.removeSender(item))
        );
        container.append(chip);
      }
      if (senders.length)
        container.append(button('+ From', 'control-pill', () => this.insertOperator('from:')));
    }
    people() {
      return RCSGlobalSearchModel.matchPeople(this.cache, this.input.value, {
        filter: this.filter,
        chatType: this.chatType || 'all',
        status: this.filter,
        sort: this.effectiveSort(),
        wholeWord: this.wholeWord,
        ignoreFields: this.scope === 'people'
      });
    }
    countPeople(
      query = this.input.value,
      { filter = this.filter, chatType = this.chatType || 'all', ignoreFields = this.scope === 'people' } = {}
    ) {
      const key = JSON.stringify([
        this.cacheVersion || 0,
        this.cache.size,
        query,
        filter,
        chatType,
        this.wholeWord,
        ignoreFields
      ]);
      this.peopleCountCache ||= new Map();
      if (this.peopleCountCache.has(key)) return this.peopleCountCache.get(key);
      if (this.peopleCountCache.size > 16) this.peopleCountCache.clear();
      const count = RCSGlobalSearchModel.countPeople
        ? RCSGlobalSearchModel.countPeople(this.cache, query, {
            filter,
            chatType,
            status: filter,
            wholeWord: this.wholeWord,
            ignoreFields
          })
        : RCSGlobalSearchModel.matchPeople(this.cache, query, {
            filter,
            chatType,
            status: filter,
            wholeWord: this.wholeWord,
            ignoreFields
          }).length;
      this.peopleCountCache.set(key, count);
      return count;
    }
    renderAppliedFilters() {
      const filters = this.queryState.filters,
        senders = filters.filter((item) => item.kind === 'from'),
        choices = senders.length ? this.senderChoices() : [],
        signature = JSON.stringify([
          filters,
          this.filter,
          this.chatType,
          this.sort,
          this.scope,
          this.from,
          this.dates,
          this.dateLabel,
          choices
            .filter((choice) =>
              senders.some((item) => C().normalize(item.value) === C().normalize(choice.name))
            )
            .map((choice) => [choice.name, choice.avatar])
        ]);
      if (this.chips.dataset.filters === signature) return;
      this.chips.dataset.filters = signature;
      this.chips.replaceChildren();
      const add = (
        label: string,
        remove: () => void,
        aria: string,
        identity: { name: string; token?: string; avatar?: string } | undefined,
        shape = 'filter'
      ) => {
        const el = make('span', identity ? 'sender-chip' : 'filter-chip');
        if (identity) {
          el.setAttribute('aria-label', 'Messages from ' + identity.name);
          if (!identity.avatar) {
            const glyph = svg('user');
            glyph.classList.add('sender-chip-icon');
            el.append(glyph);
          }
          if (identity.avatar) {
            const avatar = this.avatar(identity, 'global-filter:' + identity.token);
            avatar.className = 'sender-chip-avatar';
            el.append(avatar);
          }
        } else el.append(appliedGlyph(shape));
        el.append(make('span', 'sender-chip-value', label), icon(aria, 'close', remove));
        this.chips.append(el);
      };
      for (const item of this.messageScope() ? filters : []) {
        if (item.kind === 'from') {
          const value = C().normalize(item.value),
            identity = choices.find((choice) => C().normalize(choice.name) === value) || {
              name: item.value,
              token: item.token
            };
          add(
            value === 'me' ? 'You' : value === 'them' ? 'Other people' : identity.name,
            () => this.removeSender(item),
            'Remove sender ' + item.value,
            identity
          );
        } else
          add(
            item.label,
            () => {
              this.queryState.remove(item.key);
              this.invalidate();
            },
            'Remove ' + item.value + ' filter',
            undefined,
            filterShape(item.kind, item.value)
          );
      }
      if (this.chatType && this.chatType !== 'all')
        add(
          this.chatType === 'groups' ? 'Groups' : 'Direct',
          () => {
            this.chatType = 'all';
            this.invalidate();
          },
          'Remove chat type filter',
          undefined,
          filterShape('chatType', this.chatType)
        );
      if (this.effectiveSort() !== 'newest')
        add(
          (
            { alphabetical: 'A–Z', unread: 'Unread first', relevant: 'Relevant', oldest: 'Oldest' } as Record<
              string,
              string
            >
          )[this.effectiveSort()],
          () => {
            this.sort = 'newest';
            this.invalidate();
          },
          'Remove sort filter',
          undefined,
          filterShape('sort', this.effectiveSort())
        );
      if (this.filter !== 'all')
        add(
          this.filter[0].toUpperCase() + this.filter.slice(1),
          () => {
            this.filter = 'all';
            this.invalidate();
          },
          'Remove conversation filter',
          undefined,
          filterShape('status', this.filter)
        );
      if (this.messageScope() && this.from !== 'all')
        add(
          'From: ' + this.from,
          () => {
            this.from = 'all';
            this.invalidate();
          },
          'Remove sender filter',
          undefined,
          'user'
        );
      if (this.messageScope() && (this.dates.from || this.dates.to))
        add(
          this.datePicker!.compactSummary(),
          () => this.datePicker!.reset(),
          'Remove date filter',
          undefined,
          'calendar'
        );
      if (this.messageScope() && senders.length) {
        const addSender = icon('Add sender', 'user', () => this.insertOperator('from:'));
        addSender.classList.add('global-filter-add');
        this.chips.append(addSender);
      }
      const hidden = this.searchDismissed || !this.chips.childElementCount;
      if (this.chips.hidden !== hidden) {
        this.chips.hidden = hidden;
        this.updateLayout();
      }
      globalThis.RCSFilterRail?.fit(this.chips);
    }
    updateTypingControls() {
      this.clear.hidden = !this.input.value;
      this.shortcut.hidden = true;
      const scopeHidden =
        this.searchDismissed ||
        !(this.focused || this.input.value || this.scope !== 'people' || this.filtersActive());
      if (this.scopeBar.hidden !== scopeHidden) {
        this.scopeBar.hidden = scopeHidden;
        this.updateLayout();
      }
      this.results.setAttribute('aria-busy', 'true');
      if (!this.panel.hidden && !this.contextInvalidated) this.showLoadingResults();
    }
    updateControls(peopleRecords?: ChatRecord[] | null) {
      if (this.queryPending && !this.contextInvalidated) {
        this.updateTypingControls();
        return;
      }
      this.results.setAttribute('aria-busy', String(Boolean(this.searching)));
      const query = this.input.value,
        parsed = C().parseQuery(this.queryValue()),
        people = peopleRecords ? peopleRecords.length : this.countPeople(query)!,
        messages = this.messageScope(),
        showCounts = Boolean(query.trim() || this.filtersActive() || this.scope === 'messages'),
        known = this.countKey === JSON.stringify(this.parameters()),
        count = (value: number) => (value > 999 ? '999+' : value.toLocaleString());
      this.clear.hidden = !query;
      this.shortcut.hidden = true;
      const scopeHidden =
        this.searchDismissed || !(this.focused || query || this.scope !== 'people' || this.filtersActive());
      if (this.scopeBar.hidden !== scopeHidden) {
        this.scopeBar.hidden = scopeHidden;
        this.updateLayout();
      }
      // A tab's count describes its remembered filters, not the active tab's rows.
      const peopleState =
          this.scope === 'people'
            ? this
            : this.tabStates?.people || { filter: 'all', chatType: 'all', sort: 'newest' },
        peopleCount = (
          this.scope === 'people'
            ? people
            : this.countPeople(query, {
                filter: peopleState.filter,
                chatType: peopleState.chatType || 'all',
                ignoreFields: true
              })
        )!;
      const messageState =
          this.scope === 'messages' ? this : this.tabStates?.messages || { filter: 'all', chatType: 'all' },
        messageContextMatches =
          (messageState.filter || 'all') === this.filter &&
          (messageState.chatType || 'all') === (this.chatType || 'all');
      const countContext = (key: string | SearchParameters | undefined) => {
          if (!key) return '';
          const { sort, ...criteria } = typeof key === 'string' ? JSON.parse(key) : key;
          return JSON.stringify(criteria);
        },
        currentCountContext = countContext(this.parameters()),
        messageKnown = messageContextMatches && countContext(this.countKey) === currentCountContext,
        messagePending =
          messageContextMatches && this.searching && countContext(this.inFlightKey) === currentCountContext,
        messageCount = messageKnown ? count(this.savedTotal) : messagePending ? '…' : '';
      for (const [value, el] of Object.entries(this.scopeButtons)) {
        const state = value === this.scope ? this : this.tabStates?.[value],
          badge =
            (state?.filter && state.filter !== 'all' ? 1 : 0) +
            (state?.chatType && state.chatType !== 'all' ? 1 : 0) +
            (state?.sort && state.sort !== 'newest' ? 1 : 0) +
            (value !== 'people'
              ? this.queryState.filters.filter((item) => !['before', 'after'].includes(item.kind)).length
              : 0);
        el.dataset.filterCount = (badge || '') as string;
        el.title = badge ? `${badge} applied ${badge === 1 ? 'filter' : 'filters'}` : '';
        if (this.scopeCounts[value])
          this.scopeCounts[value].textContent = showCounts
            ? value === 'people'
              ? count(peopleCount)
              : messageCount
            : '';
        el.classList.toggle('active', this.scope === value);
        el.setAttribute('aria-selected', String(this.scope === value));
        el.setAttribute(
          'aria-label',
          (value === 'all' ? 'All' : value === 'people' ? 'People' : 'Messages') +
            (showCounts && value !== 'all' && (value === 'people' || messageCount)
              ? ` (${value === 'people' ? peopleCount.toLocaleString() : messageKnown ? this.savedTotal.toLocaleString() : 'updating'})`
              : '')
        );
      }
      const filter = this.controlButtons.filter,
        date = this.controlButtons.date,
        filterActive = this.filterIsActive(),
        dateActive = Boolean(this.dates.from || this.dates.to || parsed.after.length || parsed.before.length);
      filter.classList.toggle('active', filterActive);
      filter.setAttribute('aria-pressed', String(filterActive));
      date.hidden = !messages;
      date.disabled = !messages;
      date.title = messages ? 'Filter messages by date' : 'Date filters are available in Messages and All';
      date.classList.toggle('active', messages && dateActive);
      date.setAttribute('aria-pressed', String(messages && dateActive));
      this.updateFilterIndicator();
      this.renderAppliedFilters();
      const activeBf = this.activeBackfillState(),
        bs = activeBf?.bs || null;
      const directoryBusy = this.loading && (this.scope === 'people' || !this.savedHits.length),
        backfillRunning = bs?.state === 'running',
        busy =
          !this.contextInvalidated &&
          Boolean(
            directoryBusy ||
              (this.searching && !this.loadingMore && !this.backgroundSearch) ||
              this.summaryLoading ||
              this.importing ||
              this.savingPending ||
              backfillRunning
          );
      this.refresh.disabled = Boolean(
        this.contextInvalidated ||
          this.loading ||
          (this.searching && !this.loadingMore) ||
          this.summaryLoading
      );
      this.refresh.classList.toggle('busy', busy);
      this.refresh.setAttribute('aria-busy', String(busy));
      this.refresh.title = this.contextInvalidated
        ? 'Refresh this Reddit tab to reconnect'
        : this.loading
          ? 'Checking conversations…'
          : this.importing
            ? 'Checking Reddit’s local cache…'
            : backfillRunning
              ? 'Searching older messages…'
              : this.savingPending
                ? 'Saving captured messages…'
                : this.searching && !this.loadingMore && !this.backgroundSearch
                  ? 'Searching saved messages…'
                  : this.summaryLoading
                    ? 'Reading saved previews…'
                    : 'Refresh saved results';
      this.refresh.setAttribute('aria-label', this.refresh.title);
      const moreButton = this.rowCache.get('more')?.node as HTMLButtonElement | undefined;
      if (moreButton) {
        moreButton.textContent = this.loadingMore ? 'Loading more saved matches…' : 'Load more saved matches';
        moreButton.disabled = Boolean(this.loadingMore);
        moreButton.setAttribute('aria-busy', String(Boolean(this.loadingMore)));
      }
      const paramsKey = JSON.stringify(this.parameters()),
        appliedCurrent = this.appliedKey === paramsKey;
      const displayTotal = this.savedTotal,
        displayRooms = this.savedRooms;
      const plusMark = Boolean(bs && (bs.state === 'paused' || bs.state === 'running') && displayTotal > 0)
        ? '+'
        : '';
      const watermarkMode = Boolean(bs && (bs.state === 'running' || bs.state === 'paused'));
      this.status.textContent =
        messages && this.searchingMode()
          ? known
            ? watermarkMode
              ? `${displayTotal.toLocaleString()}${plusMark} ${displayTotal === 1 && !plusMark ? 'match' : 'matches'}`
              : `${displayTotal.toLocaleString()} ${displayTotal === 1 ? 'match' : 'matches'} · ${displayRooms.toLocaleString()} ${displayRooms === 1 ? 'chat' : 'chats'}`
            : 'Searching saved messages…'
          : `${people.toLocaleString()} ${this.filter === 'requests' ? 'requests' : 'chats'}`;
      if (this.scope === 'all' && this.searchingMode())
        this.status.textContent = `${people.toLocaleString()} ${people === 1 ? 'chat' : 'chats'} · ${known ? displayTotal.toLocaleString() + plusMark : '…'} ${watermarkMode ? (known && displayTotal === 1 && !plusMark ? 'match' : 'matches') : 'message ' + (known && displayTotal === 1 && !plusMark ? 'match' : 'matches')}`;
      // Missing or partial coverage is never reported as complete.
      // Kept out of the status line so compact and floating chat do not truncate the counts.
      const backfillComplete = Boolean(
        bs &&
          (bs.state === 'complete' || bs.state === 'window-complete') &&
          !(bs.inaccessibleCount > 0) &&
          !(bs.unreadableCount > 0)
      );
      this.coverageNote.hidden = !(
        messages &&
        this.searchingMode() &&
        known &&
        displayTotal > 0 &&
        !this.savedComplete &&
        !backfillComplete &&
        !watermarkMode
      );
      let backfillDetailTitle = '';
      if (bs && !this.valuePicker() && !parsed.invalid && !this.contextInvalidated) {
        const wm = bs.watermark > 0 ? C().dayLabel(bs.watermark) : '';
        const baseCount = known && (displayTotal > 0 || this.scope === 'all') ? this.status.textContent : '';
        const join = (prefix: string, detail: string) => (prefix ? `${prefix} · ${detail}` : detail);
        const partialSuffix =
          (bs.inaccessibleCount > 0
            ? ` · ${bs.inaccessibleCount.toLocaleString()} ${bs.inaccessibleCount === 1 ? 'chat' : 'chats'} couldn’t be searched`
            : '') + (bs.unreadableCount > 0 ? ' · Some messages couldn’t be read' : '');
        if (bs.totalRooms > 0)
          backfillDetailTitle =
            ` · Checked ${Number(bs.searchedRooms || 0).toLocaleString()} of ${Number(bs.totalRooms).toLocaleString()} chats` +
            (wm ? ` back to ${wm}` : '');
        if (bs.state === 'running') {
          const detail = bs.rateLimited
            ? 'Paused for Reddit’s rate limit…'
            : wm
              ? `Searching back to ${wm}…`
              : 'Searching older messages…';
          this.status.textContent = join(baseCount, detail);
        } else if (bs.state === 'paused') {
          const detail = wm ? `Back to ${wm} · Scroll for older` : 'Scroll for older messages';
          this.status.textContent = join(baseCount, detail) + partialSuffix;
        } else if (bs.state === 'window-complete' && !partialSuffix) {
          this.status.textContent = join(this.status.textContent, 'All chats searched for these dates');
        } else if (bs.state === 'complete' && !partialSuffix) {
          this.status.textContent = join(this.status.textContent, 'All chats searched');
        } else if (bs.state === 'other-tab') {
          this.status.textContent = join(baseCount, 'Searching in another tab…');
        } else if (bs.state === 'partial' || partialSuffix) {
          this.status.textContent = this.status.textContent + partialSuffix;
        }
      }
      if (directoryBusy)
        this.status.textContent = this.cache.size
          ? 'Checking saved conversations…'
          : 'Connecting to conversations…';
      if (!this.loading && this.importing && !backfillRunning)
        this.status.textContent += ' · Checking cache…';
      else if (
        !this.loading &&
        this.searching &&
        !this.loadingMore &&
        !this.backgroundSearch &&
        known &&
        !backfillRunning
      )
        this.status.textContent += ' · Updating…';
      if (this.cacheError && !this.importing) this.status.textContent += ' · Cache check paused';
      if (this.navigationNotice || this.notice)
        this.status.textContent += ` · ${this.navigationNotice || this.notice}`;
      if (this.valuePicker()) this.status.textContent = 'Choose a sender';
      else if (parsed.invalid)
        this.status.textContent =
          RCSGlobalSearchModel.queryFeedback(parsed) || 'Complete the filter expression';
      this.input.setAttribute('aria-invalid', String(parsed.invalid));
      if (this.contextInvalidated)
        this.status.textContent = 'Extension updated. Refresh this Reddit tab to reconnect.';
      this.status.title =
        this.savingError ||
        this.cacheError ||
        this.status.textContent +
          backfillDetailTitle +
          (messages && this.hasMore && appliedCurrent
            ? ` · ${this.savedHits.length.toLocaleString()} loaded`
            : '') +
          (this.importing
            ? ' · Checking Reddit’s local cache in the background' +
              (this.cacheProgress
                ? ' · ' + this.cacheProgress.scanned.toLocaleString() + ' records checked'
                : '')
            : '');
    }
    render() {
      if (this.destroyed || this.suspended) return;
      if (this.queryPending) {
        this.updateTypingControls();
        return;
      }
      this.resetSearchPosition();
      if (this.layoutDirty) this.updateLayout(true);
      if (this.changedMedia?.size) this.invalidateMediaMeasurements();
      if (
        !this.directoryStarted &&
        !(globalThis.RCSDirectory as RCSDirectorySearchApi | undefined)?.getStartup?.().pending
      )
        this.ensureData(false, true);
      this.query = this.queryValue();
      const people = this.scope === 'messages' ? null : this.people();
      this.updateControls(people);
      this.makeItems(people);
      this.renderWindow();
      if (!this.queryPending && this.shouldSearchMessages()) this.searchSaved();
      if (!this.queryPending) this.syncBackfill();
    }
    backfillPlan() {
      const query = this.queryValue().trim();
      const compiled = C().compilePlan?.(query, {
        from: this.from,
        wholeWord: this.wholeWord,
        dates: this.dates
      });
      if (compiled?.invalid || compiled?.impossible) return null;
      const start = Number.isFinite(compiled?.timeRange?.start) ? compiled.timeRange.start : -Infinity;
      const end = Number.isFinite(compiled?.timeRange?.end) ? compiled.timeRange.end : Infinity;
      const baseRoomIds =
        this.filter !== 'all' || (this.chatType && this.chatType !== 'all')
          ? [...this.cache.values()]
              .filter((record) => this.roomAllowed(record))
              .map((record) => record.id)
              .sort()
          : null;
      // Phase D: lossless `from:` room pruning — exclude resolved 1:1 direct rooms whose counterparty cannot match any required sender.
      // Group, modmail, unresolved, or uncached rooms are never excluded.
      let excludeRoomIds: string[] | null = null;
      if (compiled?.roomPruneSenders?.length && this.cache.size) {
        const wanted = compiled.roomPruneSenders;
        const excluded: string[] = [];
        for (const [id, record] of this.cache) {
          if (!direct(record)) continue;
          if (record.identityPending || record.status === 'participants-unavailable') continue;
          if ((record.participantIds?.length || 0) > 1 || (record.participants?.length || 0) > 1) continue;
          const names = [
            record.name,
            ...(record.participants || []),
            ...(record.aliases || []),
            ...(record.participantIds || []),
            ...(record.identities || []).flatMap((p) => [p.name, p.id, ...(p.aliases || [])])
          ].filter((v) => typeof v === 'string' && v && v !== 'Username unavailable' && v !== 'Empty room');
          if (!names.length) continue;
          const summary = this.summaries?.get(id);
          if (summary?.author && !summary.authorSelf) names.push(summary.author);
          if (!wanted.some((target) => names.some((candidate) => C().matches(candidate, target))))
            excluded.push(id);
        }
        if (excluded.length) excludeRoomIds = excluded.sort();
      }
      const coverageKey = JSON.stringify([
        baseRoomIds,
        excludeRoomIds,
        Number.isFinite(start) ? start : null,
        Number.isFinite(end) ? end : null
      ]);
      const earlyStop = Boolean(this.hasActiveMessageCriteria() && this.effectiveSort() === 'newest');
      const queryKey = JSON.stringify([coverageKey, query, this.from, this.wholeWord, earlyStop]);
      const queryCriteria: SearchParameters = {
        query,
        from: this.from,
        wholeWord: this.wholeWord,
        dates: { ...this.dates },
        ...(baseRoomIds ? { roomIds: baseRoomIds } : {})
      };
      return {
        roomIds: baseRoomIds,
        excludeRoomIds,
        start,
        end,
        coverageKey,
        queryKey,
        earlyStop,
        queryCriteria
      };
    }
    activeBackfillState() {
      if (!this.messageScope() || !this.searchingMode() || !this.backfillState) return null;
      const plan = this.backfillPlan();
      if (!plan) return null;
      const bs = this.backfillState;
      if (
        bs.queryKey === plan.queryKey ||
        (bs.coverageKey === plan.coverageKey && ['complete', 'window-complete', 'partial'].includes(bs.state))
      )
        return { plan, bs };
      return null;
    }
    currentBackfillPlanKey() {
      return this.backfillPlan()?.queryKey || '';
    }
    stopBackfill(userStopped = false) {
      this.backfillGeneration = (this.backfillGeneration || 0) + 1;
      const task = this.backfillTask;
      this.backfillTask = null;
      if (task) {
        try {
          task.cancel?.();
        } catch {}
      }
      if (userStopped) {
        this.backfillStoppedKey = this.backfillPlanKey;
        if (this.backfillState)
          this.backfillState = {
            ...this.backfillState,
            state: 'paused',
            reason: 'stopped',
            rateLimited: false
          };
      } else {
        this.backfillPlanKey = '';
        this.backfillCoverageKey = '';
        this.backfillState = null;
      }
      if (!this.destroyed) this.updateControls();
    }
    hasActiveMessageCriteria() {
      const parsed = C().parseQuery(this.queryValue());
      if (parsed.invalid) return false;
      return Boolean(
        parsed.terms.length ||
          parsed.phrases.length ||
          parsed.excluded.length ||
          parsed.from.length ||
          this.from !== 'all' ||
          parsed.hasImage ||
          parsed.hasGif ||
          parsed.hasLink ||
          parsed.hasFile ||
          parsed.hasVideo ||
          parsed.hasAudio ||
          parsed.after.length ||
          parsed.before.length ||
          this.dates?.from ||
          this.dates?.to
      );
    }
    bottomVisibleMessageIndex() {
      const bottom = this.results.scrollTop + (this.results.clientHeight || 520);
      let lo = 0,
        hi = this.items.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (this.items[mid].offset <= bottom) lo = mid + 1;
        else hi = mid;
      }
      return this.items[lo - 1]?.lastMessageIndex ?? -1;
    }
    checkScrollLoad() {
      const nearBottom = this.results.scrollTop + this.results.clientHeight >= this.totalHeight - 300;
      if (nearBottom && this.hasMore) {
        this.searchSaved(true);
        return;
      }
      const bs = this.backfillState;
      const bottomIdx = this.bottomVisibleMessageIndex();
      // Proactively advance the certified watermark before the user scrolls into uncertified older matches.
      const approachingWatermark = Boolean(
        bs?.state === 'paused' &&
          bs.reason === 'target' &&
          bottomIdx >= 0 &&
          bottomIdx + 12 >= (bs.certifiedCount || this.backfillTarget || 20)
      );
      if (nearBottom || approachingWatermark) this.maybeLoadOlderOnScroll(bottomIdx);
    }
    maybeLoadOlderOnScroll(bottomIdx = -1) {
      if (this.roomOnly || this.destroyed || this.suspended || this.contextInvalidated || this.searching)
        return;
      if (
        this.scope === 'people' ||
        !this.searchingMode() ||
        this.panel.hidden ||
        this.searchDismissed ||
        this.valuePicker()
      )
        return;
      if (
        typeof globalThis.RCSMessages?.coverage !== 'function' ||
        typeof globalThis.RCSData?.request !== 'function'
      )
        return;
      const plan = this.backfillPlan();
      if (!plan || this.backfillDoneKey === plan.coverageKey || this.backfillState?.state === 'other-tab')
        return;
      const active = this.hasActiveMessageCriteria();
      if (plan.earlyStop) {
        const nextTarget = Math.max(
          (this.backfillTarget || 20) + 25,
          (this.backfillState?.certifiedCount || 0) + 25,
          bottomIdx >= 0 ? bottomIdx + 35 : 0
        );
        if (this.backfillTask) {
          if (nextTarget > this.backfillTarget) {
            this.backfillTarget = nextTarget;
            this.backfillTask.retarget?.({
              roomIds: plan.roomIds,
              excludeRoomIds: plan.excludeRoomIds,
              start: plan.start,
              end: plan.end,
              targetMatches: this.backfillTarget,
              queryCriteria: plan.queryCriteria
            });
          }
          return;
        }
        this.backfillTarget = nextTarget;
        this.syncBackfill({ continueRun: true, maxRequests: 300 });
        return;
      }
      if (this.hasMore || this.backfillTask) return;
      this.syncBackfill({ continueRun: true, maxRequests: active ? 300 : 12 });
    }
    syncBackfill({
      continueRun = false,
      refreshHeads = false,
      maxRequests = null
    }: {
      continueRun?: boolean;
      refreshHeads?: boolean;
      maxRequests?: number | null;
    } = {}) {
      if (this.roomOnly || this.destroyed || this.contextInvalidated) return;
      if (
        typeof globalThis.RCSMessages?.coverage !== 'function' ||
        typeof globalThis.RCSData?.request !== 'function'
      )
        return;
      if (globalThis.RCSMessages?.isEnabled?.() === false) {
        this.stopBackfill(false);
        return;
      }
      const parsed = C().parseQuery(this.queryValue());
      const eligible = Boolean(
        this.scope !== 'people' &&
          this.searchingMode() &&
          !this.panel.hidden &&
          !this.searchDismissed &&
          !this.valuePicker() &&
          !parsed.invalid
      );
      if (!eligible) {
        if (this.backfillTask) this.stopBackfill(false);
        return;
      }
      const activeCriteria = this.hasActiveMessageCriteria();
      // Do not automatically scan history when browsing unfiltered Messages with no search term;
      // load older batches on demand as the user scrolls near the bottom.
      if (!activeCriteria && !continueRun) {
        this.backfillRefreshHeads = false;
        if (this.backfillTask) this.stopBackfill(false);
        return;
      }
      const plan = this.backfillPlan();
      if (!plan) {
        if (this.backfillTask) this.stopBackfill(false);
        return;
      }
      const { coverageKey, queryKey, earlyStop, queryCriteria } = plan;
      if (!continueRun && queryKey !== this.backfillPlanKey) this.backfillTarget = 20;
      const targetMatches = earlyStop ? this.backfillTarget || 20 : 0;
      if (this.backfillTask) {
        if (queryKey !== this.backfillPlanKey) {
          this.backfillPlanKey = queryKey;
          this.backfillCoverageKey = coverageKey;
          if (this.backfillState) this.backfillState = { ...this.backfillState, queryKey, coverageKey };
          this.backfillTask.retarget?.({
            roomIds: plan.roomIds,
            excludeRoomIds: plan.excludeRoomIds,
            start: plan.start,
            end: plan.end,
            targetMatches,
            queryCriteria
          });
          this.updateControls();
        }
        return;
      }
      const doRefreshHeads = Boolean(refreshHeads || this.backfillRefreshHeads);
      if (
        !continueRun &&
        !doRefreshHeads &&
        (this.backfillStoppedKey === queryKey ||
          this.backfillPausedKey === queryKey ||
          this.backfillDoneKey === coverageKey)
      )
        return;
      this.backfillRefreshHeads = false;
      if (continueRun || doRefreshHeads) {
        this.backfillStoppedKey = '';
        this.backfillPausedKey = '';
        if (doRefreshHeads) this.backfillDoneKey = '';
      }
      const generation = this.generation,
        bfGen = (this.backfillGeneration = (this.backfillGeneration || 0) + 1);
      this.backfillPlanKey = queryKey;
      this.backfillCoverageKey = coverageKey;
      this.backfillState = {
        queryKey,
        coverageKey,
        state: 'running',
        watermark: 0,
        searchedRooms: 0,
        totalRooms: 0,
        inaccessibleCount: 0,
        unreadableCount: 0,
        requestsUsed: 0,
        rateLimited: false
      };
      this.updateControls();
      if (!this.queryPending && !this.panel.hidden) {
        this.makeItems();
        this.renderWindow();
      }
      let lastProgressPaint = -Infinity;
      const task = RCSData!.request<Partial<BackfillState>>(
        'backfill',
        {
          plan: {
            roomIds: plan.roomIds,
            excludeRoomIds: plan.excludeRoomIds,
            start: plan.start,
            end: plan.end,
            targetMatches,
            queryCriteria,
            ...(Number.isInteger(maxRequests) && maxRequests! > 0 ? { maxRequests } : {}),
            ...(doRefreshHeads ? { refreshHeads: true } : {})
          }
        },
        (progress) => {
          if (
            this.destroyed ||
            generation !== this.generation ||
            bfGen !== this.backfillGeneration ||
            this.backfillTask !== task
          )
            return;
          const prevState = this.backfillState?.state || '',
            prevRate = Boolean(this.backfillState?.rateLimited);
          if ((progress as Partial<BackfillState> | undefined)?.state) {
            this.backfillState = {
              ...this.backfillState!,
              ...(progress as Partial<BackfillState>),
              queryKey: this.backfillPlanKey,
              coverageKey: this.backfillCoverageKey,
              rateLimited: false
            };
          } else if ((progress as Partial<BackfillState> | undefined)?.label) {
            this.backfillState = {
              ...(this.backfillState ||
                ({
                  queryKey: this.backfillPlanKey,
                  coverageKey: this.backfillCoverageKey,
                  state: 'running'
                } as BackfillState)),
              queryKey: this.backfillPlanKey,
              coverageKey: this.backfillCoverageKey,
              label: (progress as Partial<BackfillState>).label,
              rateLimited: /request limit/i.test((progress as Partial<BackfillState>).label!)
            };
          }
          const stateChanged = this.backfillState!.state !== prevState,
            now = performance.now();
          if (!stateChanged && this.backfillState!.rateLimited === prevRate && now - lastProgressPaint < 250)
            return;
          lastProgressPaint = now;
          this.updateControls();
          if (this.queryPending || this.panel.hidden) return;
          if (stateChanged) {
            this.makeItems();
            this.renderWindow();
            return;
          }
          const footer = this.itemsByKey?.get('loading-more');
          if (footer) {
            footer.text = this.backfillFooterLabel(this.backfillState);
            const label = this.rowCache.get(footer.key!)?.node.querySelector('.loading-more-text');
            if (label && label.textContent !== footer.text) label.textContent = footer.text;
          }
        }
      );
      this.backfillTask = task;
      task.promise
        .then((result) => {
          if (
            this.destroyed ||
            generation !== this.generation ||
            bfGen !== this.backfillGeneration ||
            this.backfillTask !== task
          )
            return;
          this.backfillTask = null;
          const finalState = result?.state || 'partial';
          this.backfillState = {
            ...(result as BackfillState),
            state: finalState,
            queryKey: this.backfillPlanKey,
            coverageKey: this.backfillCoverageKey,
            rateLimited: false
          };
          if (finalState === 'paused') this.backfillPausedKey = this.backfillPlanKey;
          else if (
            finalState === 'complete' ||
            finalState === 'window-complete' ||
            finalState === 'partial' ||
            finalState === 'unavailable'
          )
            this.backfillDoneKey = this.backfillCoverageKey;
          this.dirty = true;
          this.updateControls();
          if (!this.queryPending && !this.panel.hidden) {
            this.makeItems();
            this.renderWindow();
          }
          if (!this.suspended && this.summaryDirty && this.shouldLoadSummaries()) this.loadSummaries();
          if (!this.suspended && this.shouldSearchMessages()) {
            clearTimeout(this.captureTimer!);
            this.captureTimer = null;
            this.searchSaved();
          }
        })
        .catch(() => {
          if (
            this.destroyed ||
            generation !== this.generation ||
            bfGen !== this.backfillGeneration ||
            this.backfillTask !== task
          )
            return;
          this.backfillTask = null;
          this.backfillPausedKey = this.backfillPlanKey;
          this.backfillState = {
            ...(this.backfillState || ({} as BackfillState)),
            queryKey: this.backfillPlanKey,
            coverageKey: this.backfillCoverageKey,
            state: 'paused',
            reason: 'error',
            rateLimited: false
          };
          this.updateControls();
          if (!this.queryPending && !this.panel.hidden) {
            this.makeItems();
            this.renderWindow();
          }
          if (!this.suspended && this.summaryDirty && this.shouldLoadSummaries()) this.loadSummaries();
        });
    }
    parameters(): SearchParameters {
      return {
        query: this.queryValue().trim(),
        from: this.from,
        wholeWord: this.wholeWord,
        sort: this.sort,
        dates: { ...this.dates },
        ...(this.filter !== 'all' || (this.chatType && this.chatType !== 'all')
          ? {
              roomIds: [...this.cache.values()]
                .filter((record) => this.roomAllowed(record))
                .map((record) => record.id)
            }
          : {})
      };
    }
    async refreshSavedRooms(
      parameters: SearchParameters,
      wanted: number,
      read: (
        options: SearchParameters & { limit?: number; offset?: number; searchSince?: number }
      ) => Promise<RCSMessagesSearchResult>
    ) {
      const outline = await read({ ...parameters, limit: 1, offset: 0, searchSince: this.searchRevision });
      if (!outline.searchRevision || !Array.isArray(outline.searchRooms)) return null;
      const changed = new Set(outline.searchRooms);
      const readSnapshot = async (
        options: SearchParameters & { limit?: number; offset?: number; searchSince?: number }
      ) => {
        const page = await read(options);
        if (page.searchRevision !== outline.searchRevision) throw changedSnapshot;
        return page;
      };
      const rooms = parameters.roomIds ? parameters.roomIds.filter((id) => changed.has(id)) : [...changed];
      const boundary = this.savedHits.at(-1),
        sort = parameters.sort,
        parsed = C().parseQuery(parameters.query);
      const scores = new WeakMap<RCSMessageRecord, number>(),
        score = (record: RCSMessageRecord) => {
          if (sort !== 'relevant') return 0;
          if (!scores.has(record))
            scores.set(
              record,
              record.searchScore ??
                C().relevanceScore(record.text!, parsed, { wholeWord: parameters.wholeWord })
            );
          return scores.get(record)!;
        };
      const compare = (a: RCSMessageRecord, b: RCSMessageRecord) =>
        score(b) - score(a) ||
        (sort === 'oldest' ? 1 : -1) * (timestamp(a) - timestamp(b)) ||
        a.roomId!.localeCompare(b.roomId!) ||
        a.id!.localeCompare(b.id!);
      // The old last row is a rank boundary. Any unchanged row before it is
      // already known. Re-read changed rooms only up to that same boundary.
      const prefix = new Map(
        this.savedHits
          .filter((record) => !changed.has(record.roomId!))
          .map((record) => [savedHitKey(record), record])
      );
      if (rooms.length && boundary) {
        let offset = 0;
        while (offset < wanted) {
          const page = await readSnapshot({
            ...parameters,
            roomIds: rooms,
            offset,
            limit: Math.min(SAVED_READ_LIMIT, wanted - offset)
          });
          const records = page.records || [];
          for (const record of records) {
            if (compare(record, boundary) > 0) break;
            prefix.set(savedHitKey(record), record);
          }
          if (!page.hasMore || !records.length || compare(records.at(-1)!, boundary) > 0) break;
          offset += records.length;
        }
      }
      const sorted = [...prefix.values()].sort(compare).slice(0, wanted);
      const expected = Math.min(wanted, outline.total || 0);
      // When changed rows leave the prefix, fill exactly the resulting gap.
      // Everything before this offset is already known from the two inputs.
      const seen = new Set(sorted.map(savedHitKey));
      let offset = sorted.length;
      while (offset < expected) {
        const page = await readSnapshot({
          ...parameters,
          offset,
          limit: Math.min(SAVED_READ_LIMIT, expected - offset)
        });
        const records = page.records || [];
        if (!records.length) return null;
        for (const record of records) {
          const key = savedHitKey(record),
            previous = sorted.at(-1);
          if (seen.has(key) || (previous && compare(previous, record) > 0)) return null;
          sorted.push(record);
          seen.add(key);
        }
        offset += records.length;
      }
      // A commit between the local reads can shift the boundary. If the
      // head or count disagree, use the ordinary full-prefix refresh.
      if (
        sorted.length !== expected ||
        (sorted.length && savedHitKey(sorted[0]) !== savedHitKey(outline.records?.[0]))
      )
        return null;
      return { ...outline, records: sorted, hasMore: sorted.length < (outline.total || 0) };
    }
    async searchSaved(more = false) {
      if (
        this.contextInvalidated ||
        this.destroyed ||
        this.queryPending ||
        (!this.suggestions.hidden && !this.suggestionsAtBoundary) ||
        this.valuePicker() ||
        C().parseQuery(this.queryValue()).invalid ||
        !this.shouldSearchMessages() ||
        !globalThis.RCSMessages
      )
        return;
      const parameters = this.parameters(),
        key = JSON.stringify(parameters),
        records = this.scope !== 'people';
      if (
        this.captureTimer &&
        key === (records ? this.appliedKey : this.countKey) &&
        !more &&
        !this.retryWrites
      )
        return;
      if (this.searching) {
        if (key !== this.inFlightKey || (records && !this.inFlightRecords) || this.dirty) this.queued = true;
        return;
      }
      if (this.failedKey === key && !this.retryWrites) return;
      if (!more && key === (records ? this.appliedKey : this.countKey) && !this.dirty) return;
      if (more && (!this.hasMore || key !== this.appliedKey)) return;
      const preserveViewport = key === this.appliedKey,
        positionRevision = this.positionRevision,
        wanted =
          records && !more && preserveViewport
            ? Math.max(INITIAL_MESSAGE_PAGE, this.savedHits.length)
            : records
              ? INITIAL_MESSAGE_PAGE
              : 1;
      const generation = this.generation;
      this.loadingMore = Boolean(more);
      this.backgroundSearch = key === this.countKey && !this.retryWrites;
      this.searching = true;
      this.inFlightKey = key;
      this.inFlightPositionRevision = this.positionRevision;
      this.inFlightRecords = records;
      this.dirty = more && this.dirty;
      this.queued = false;
      if (this.searchError) this.notice = '';
      this.searchError = '';
      this.updateControls();
      if (more) this.makeItems();
      this.renderWindow();
      const readStartedAt = performance.now();
      try {
        const parsed = C().parseQuery(parameters.query);
        const stale = () =>
          this.destroyed || generation !== this.generation || JSON.stringify(this.parameters()) !== key;
        const read = async (
          options: SearchParameters & {
            limit?: number;
            offset?: number;
            searchSince?: number;
            retryWrites?: boolean;
          }
        ) => {
          const page = await RCSMessages!.search(options);
          if (stale()) throw aborted;
          if (this.owner && page.owner && page.owner !== this.owner) {
            this.resetSaved();
            throw aborted;
          }
          return records
            ? {
                ...page,
                records: (page.records || []).map((record) =>
                  C().keepSearchPreview(record, parsed, parameters)
                )
              }
            : page;
        };
        let result: RCSMessagesSearchResult | null | undefined;
        if (
          records &&
          !more &&
          preserveViewport &&
          this.savedHits.length >= SAVED_READ_LIMIT &&
          this.searchRevision &&
          !this.retryWrites
        ) {
          try {
            result = await this.refreshSavedRooms(parameters, wanted, read);
          } catch (error) {
            if (error !== changedSnapshot) throw error;
          }
        }
        if (!result) {
          result = await read({
            ...parameters,
            limit: more ? NEXT_MESSAGE_PAGE : Math.min(SAVED_READ_LIMIT, wanted),
            offset: more ? this.savedHits.length : 0,
            ...(this.retryWrites ? { retryWrites: true } : {})
          });
          if (records && !more) {
            const fetched = new Map<string | null | undefined, RCSMessageRecord>();
            let offset = 0,
              revision = result.searchRevision;
            for (;;) {
              const page = result.records || [];
              for (const record of page) fetched.set(savedHitKey(record), record);
              offset += page.length;
              if (!result.hasMore || offset >= wanted || !page.length) break;
              result = await read({
                ...parameters,
                limit: Math.min(SAVED_READ_LIMIT, wanted - offset),
                offset
              });
              if (revision !== result.searchRevision) revision = undefined;
            }
            result = { ...result, records: [...fetched.values()], searchRevision: revision };
          }
        }
        if (stale()) return;
        if (records && !more) this.savedRefreshCost = performance.now() - readStartedAt;
        if (this.owner && result.owner && result.owner !== this.owner) {
          this.resetSaved();
          return;
        }
        if (result.owner) this.setOwner(result.owner);
        this.savedTotal = result.total || 0;
        this.savedComplete = result.coverage?.complete === true;
        this.savedRooms = Array.isArray(result.matchedRooms)
          ? result.matchedRooms.length
          : Number(result.matchedRooms) ||
            new Set((result.records || []).map((record) => record.roomId)).size;
        this.countKey = key;
        this.savedMediaCounts = result.mediaCounts || null;
        this.mediaCountKey = result.mediaCounts ? key : '';
        this.availableMediaTypes = new Set(['image', 'gif', 'link', ...(result.availableMediaTypes || [])]);
        this.failedKey = '';
        this.savingError = result.savingError || '';
        this.retryWrites = false;
        this.importing = Boolean(result.importing);
        this.cacheProgress = result.cacheProgress;
        this.cacheError = result.cacheError || '';
        this.savingPending = Boolean(result.savingPending);
        this.notice = result.savingError ? 'Some messages could not be saved' : '';
        const viewport =
          preserveViewport && positionRevision === this.positionRevision
            ? this.pendingResumeViewport || this.captureViewport()
            : null;
        if (records) {
          const page = result.records || [];
          if (more) {
            this.savedHits.push(...page);
            if (this.searchRevision !== result.searchRevision) {
              if (this.searchRevision && result.searchRevision) this.dirty = true;
              this.searchRevision = undefined;
            }
          } else {
            this.savedHits = page;
            this.searchRevision = result.searchRevision;
          }

          this.senderChoicesCache = null;
          this.hasMore = Boolean(result.hasMore);
          this.appliedKey = key;
        }
        this.makeItems();
        this.updateControls();
        this.renderWindow();
        if (viewport) this.restoreViewport(viewport);
      } catch (error) {
        if (
          error !== aborted &&
          generation === this.generation &&
          !this.destroyed &&
          JSON.stringify(this.parameters()) === key
        ) {
          this.pendingNavigation = '';
          this.contextInvalidated ||= (error as { code?: string }).code === 'RCS_CONTEXT_INVALIDATED';
          this.failedKey = key;
          this.searchError = this.notice =
            (error as { message?: string }).message || 'Saved messages unavailable';
          this.updateControls();
        }
      } finally {
        if (generation === this.generation) {
          this.searching = false;
          this.loadingMore = false;
          this.updateControls();
          const nextKey = JSON.stringify(this.parameters()),
            needsRecords = this.scope !== 'people' && nextKey !== this.appliedKey;
          if (this.queued || this.dirty || nextKey !== key || (needsRecords && !records)) {
            this.queued = false;
            if (nextKey !== key || (needsRecords && !records)) this.searchSaved();
            else this.scheduleSavedRefresh();
          } else {
            this.makeItems();
            this.renderWindow();
          }
          if (
            this.pendingNavigation &&
            !this.queryPending &&
            !this.queued &&
            !this.searching &&
            this.appliedKey === JSON.stringify(this.parameters())
          ) {
            const action = this.pendingNavigation;
            this.pendingNavigation = '';
            if (action === 'Enter') this.activateFirst();
            else this.move(action === 'ArrowDown' ? 1 : -1);
          }
        }
      }
    }
    async loadSummaries() {
      if (
        this.contextInvalidated ||
        this.suspended ||
        this.summaryLoading ||
        !globalThis.RCSMessages?.summaries
      )
        return;
      this.summaryLoading = true;
      this.updateControls();
      this.summaryDirty = false;
      const generation = this.generation;
      try {
        const result = await RCSMessages!.summaries!();
        if (generation !== this.generation || this.destroyed) return;
        if (result.owner) this.setOwner(result.owner);
        this.importing = Boolean(result.importing);
        this.cacheProgress = result.cacheProgress;
        this.cacheError = result.cacheError || '';
        this.savingPending = Boolean(result.savingPending);
        this.summaries = new Map((result.summaries || []).map((record) => [record.roomId, record]));
        if (!this.queryPending) {
          this.makeItems();
          this.renderWindow();
        }
      } catch (error) {
        if ((error as { code?: string }).code === 'RCS_CONTEXT_INVALIDATED') {
          this.contextInvalidated = true;
          this.notice = (error as { message?: string }).message!;
        }
      } finally {
        this.summaryLoading = false;
        this.updateControls();
        if (this.summaryDirty && !this.queryPending && this.shouldLoadSummaries())
          this.scheduleSavedRefresh();
      }
    }
    async setOwner(owner: string) {
      if (this.owner === owner) return;
      this.previewTried = new Set();
      this.previewResults = new Map();
      this.previewQueue = new Set();
      if (this.owner) {
        this.tabStates = {};
        this.chatType = this.filter = 'all';
        this.sort = 'newest';
        this.queryState.clear();
        this.dates = { from: '', to: '' };
      }
      this.owner = owner;
      this.recent = [];
      const generation = this.generation;
      try {
        const key = 'rcs-unified-recent:' + owner,
          result = await globalThis.chrome?.storage?.local?.get(key);
        if (!this.destroyed && generation === this.generation && this.owner === owner) {
          this.recent = Array.isArray(result?.[key])
            ? result[key].filter((value): value is string => typeof value === 'string').slice(0, 5)
            : [];
          if (!this.queryPending) {
            this.makeItems();
            this.renderWindow();
          }
        }
      } catch {}
    }
    saveRecent() {
      const query = this.input.value.trim();
      if (!query || !this.owner) return;
      this.recent = [query, ...this.recent.filter((value) => value !== query)].slice(0, 5);
      this.writeRecent();
    }
    writeRecent() {
      if (this.owner)
        globalThis.chrome?.storage?.local
          ?.set({ ['rcs-unified-recent:' + this.owner]: this.recent })
          .catch?.(() => {});
    }
    setItems(items: Omit<VirtualItem, 'offset' | 'dayIndex' | 'lastMessageIndex'>[]) {
      let offset = 0,
        dayIndex = -1,
        lastMessageIndex = -1;
      const context = JSON.stringify([this.queryValue(), this.sort, this.snippetMax || 60]);
      const next: VirtualItem[] = items.map((item, index) => {
        if (item.kind === 'day') dayIndex = index;
        if (item.kind === 'message') lastMessageIndex++;
        const r = item.record,
          value: VirtualItem = { ...item, offset, dayIndex, lastMessageIndex };
        let details: unknown[];
        if (item.kind === 'chat') {
          const preview = this.chatPreview(r as ChatRecord);
          details = [
            (r as ChatRecord).name,
            (r as ChatRecord).avatar,
            (r as ChatRecord).timestamp,
            (r as ChatRecord).lastSeq,
            (r as ChatRecord).accountUnavailable,
            (r as ChatRecord).accountState,
            (r as ChatRecord).historicalName,
            (r as ChatRecord).membership,
            (r as ChatRecord).type,
            unread(r as ChatRecord),
            preview?.text,
            preview?.stale,
            preview?.authorSelf,
            preview?.author,
            preview?.attachmentType,
            preview?.attachmentPreview,
            preview?.attachmentMime,
            preview?.attachmentWidth,
            preview?.attachmentHeight,
            this.summaries.get((r as ChatRecord).id)?.timestamp,
            this.previewResults?.get((r as ChatRecord).id)
          ];
        } else if (item.kind === 'message') {
          // Compare the payload directly so every row key stays small even for a long body or attachment URL.
          const previous = this.itemsByKey?.get(item.key!),
            payload = previous?.messagePayload;
          if (
            payload &&
            payload.text === (r as RCSMessageRecord).text &&
            payload.preview === (r as RCSMessageRecord).attachmentPreview
          ) {
            payload.text = (r as RCSMessageRecord).text;
            payload.preview = (r as RCSMessageRecord).attachmentPreview;
            value.messagePayload = payload;
          } else {
            this.messagePayloadRevision = (this.messagePayloadRevision || 0) + 1;
            value.messagePayload = {
              text: (r as RCSMessageRecord).text,
              preview: (r as RCSMessageRecord).attachmentPreview,
              revision: this.messagePayloadRevision
            };
          }
          details = [
            value.messagePayload.revision,
            (r as RCSMessageRecord).searchPreview,
            (r as RCSMessageRecord).attachmentType,
            (r as RCSMessageRecord).attachmentMime,
            (r as RCSMessageRecord).attachmentWidth,
            (r as RCSMessageRecord).attachmentHeight,
            (r as RCSMessageRecord).timestamp,
            (r as RCSMessageRecord).authorSelf,
            (r as RCSMessageRecord).author,
            (r as RCSMessageRecord).avatar,
            item.chat!.name,
            item.chat!.avatar,
            item.chat!.type,
            item.chat!.participantIds?.length,
            item.chat!.participants?.length,
            item.chat!.accountUnavailable,
            item.chat!.accountState,
            item.chat!.historicalName,
            (r as RCSMessageRecord).authorUnavailable,
            (r as RCSMessageRecord).authorHistorical
          ];
        } else if (item.kind === 'value') {
          const c = (r as SenderChoice).chat,
            preview = c ? this.chatPreview(c) : item.preview;
          details = [
            (r as SenderChoice).name,
            (r as SenderChoice).avatar,
            c?.timestamp,
            c?.membership,
            c?.accountUnavailable,
            c?.accountState,
            c?.historicalName,
            preview?.text,
            preview?.stale,
            preview?.groupName,
            preview?.authorSelf,
            preview?.author,
            preview?.attachmentType,
            preview?.attachmentPreview,
            preview?.attachmentMime,
            preview?.attachmentWidth,
            preview?.attachmentHeight
          ];
        } else if (item.kind === 'loading-more') details = ['loading-more'];
        else
          details = [
            item.text,
            item.query,
            (r as ChatRecord | undefined)?.name,
            (r as ChatRecord | undefined)?.avatar
          ];
        value.renderKey = context + JSON.stringify([item.key, item.kind, details]);
        if (item.kind === 'message')
          value.height =
            this.messageHeights.get(value.renderKey) || this.keyHeights?.get(item.key!) || value.height;
        offset += value.height;
        return value;
      });
      const prev = this.items;
      let same = this.itemsStamp === 'valid' && prev?.length === next.length;
      if (same)
        for (let i = 0; i < next.length; i++) {
          if (
            next[i].renderKey !== prev[i].renderKey ||
            next[i].height !== prev[i].height ||
            (next[i].kind === 'loading-more' && next[i].text !== prev[i].text)
          ) {
            same = false;
            break;
          }
          // Keep the virtual item and hit list on the same refreshed record.
          if (next[i].kind === 'message') prev[i].record = next[i].record;
        }
      if (same) return;
      // Every rebuild keeps the row the reader is looking at in place. Global search adds conversations and messages,
      // summaries and opened rooms re-key rows, and a refreshed search inserts hits: drawn at the old scroll offset,
      // anything added, removed or re-sized above the viewport moved the whole list (only the saved-search refresh
      // used to restore its place). The new offset is applied by the next renderWindow.
      const top = Number.isFinite(this.anchoredTop) ? this.anchoredTop : this.results?.scrollTop || 0;
      let anchor: { key: string; kind: string; within: number } | null = null;
      if (top! > 0)
        for (const item of this.items || [])
          if (item.key && item.offset + item.height > top!) {
            anchor = { key: item.key, kind: item.kind, within: top! - item.offset };
            break;
          }
      this.itemsStamp = 'valid';
      this.items = next;
      this.itemsByKey = new Map(next.filter((item) => item.key).map((item) => [item.key!, item]));
      this.totalHeight = offset;
      this.itemsRevision = (this.itemsRevision || 0) + 1;
      const found = anchor && this.itemsByKey.get(anchor.key);
      if (found && found.kind === anchor!.kind) {
        const nextTop = Math.max(0, found.offset + anchor!.within);
        if (Math.abs(nextTop - top!) > 0.5) this.anchoredTop = nextTop;
      }
    }
    // People previews: a chat on screen with no saved message gets its newest events read once (bridge method latest),
    // saved through the normal cache path, then the summaries reload (docs/chat-history-search-spec.md, People Previews).
    wantPreview(id: string) {
      if (!id || this.contextInvalidated || !globalThis.RCSData?.request || this.previewTried?.has(id))
        return;
      (this.previewQueue ||= new Set()).add(id);
      clearTimeout(this.previewTimer!);
      this.previewTimer = setTimeout(() => this.fetchPreviews(), 250);
    }
    async fetchPreviews() {
      if (this.previewBusy || this.destroyed || this.suspended || !this.previewQueue?.size) return;
      this.previewTried ||= new Set();
      this.previewResults ||= new Map();
      const ids = [...this.previewQueue].filter((id) => !this.previewTried!.has(id)).slice(0, 12);
      for (const id of ids) {
        this.previewQueue.delete(id);
        this.previewTried.add(id);
      }
      if (!ids.length) return;
      this.previewBusy = true;
      const owner = this.owner,
        generation = this.generation;
      try {
        const result = await RCSData!.request<{ rooms?: Record<string, string> }>('latest', { roomIds: ids })
          .promise;
        if (this.destroyed || generation !== this.generation || owner !== this.owner) return;
        for (const [id, state] of Object.entries(result?.rooms || {})) this.previewResults.set(id, state);
        this.summaryDirty = true;
        this.loadSummaries();
      } catch {
        // A failed read can be tried again on a later render.
        if (generation === this.generation && owner === this.owner)
          for (const id of ids) this.previewTried.delete(id);
      } finally {
        this.previewBusy = false;
        if (this.previewQueue?.size && !this.destroyed) {
          clearTimeout(this.previewTimer!);
          this.previewTimer = setTimeout(() => this.fetchPreviews(), 400);
        }
      }
    }
    chatPreview(chat: ChatRecord): MessagePreview | null {
      const stored = this.summaries?.get(chat.id),
        dir = chat.lastPreview;
      const valid = (p: MessagePreview | undefined): p is MessagePreview =>
        Boolean(p && (p.text?.trim() || p.attachmentType === 'image'));
      const candidates = [stored, dir].filter(valid);
      if (!candidates.length) return null;
      candidates.sort((a, b) => timestamp(b) - timestamp(a) || (b.seq ?? -1) - (a.seq ?? -1));
      const best = candidates[0],
        chatSeq = parseSeqNum(chat.lastSeq);
      const stale = Boolean(
        (chatSeq !== null && best.seq != null && best.seq < chatSeq) || timestamp(chat) > timestamp(best)
      );
      return stale ? { ...best, stale: true } : best;
    }
    groupPreviewsForSenders(names: string[]) {
      const namesByKey = new Map(
        names
          .filter((name) => name && !['me', 'them', 'You', 'Other people'].includes(name))
          .map((name) => [name, C().normalize(name)])
      );
      const wanted = new Set(namesByKey.values());
      const previews = new Map<string, MessagePreview>();
      if (!wanted.size) return previews;
      for (const chat of this.cache.values()) {
        if (direct(chat)) continue;
        const preview = this.chatPreview(chat);
        if (!preview || preview.authorSelf) continue;
        const author = C().normalize(preview.author);
        if (!wanted.has(author)) continue;
        const best = previews.get(author);
        if (!best || timestamp(preview) > timestamp(best))
          previews.set(author, { ...preview, groupName: chat.name || 'Group chat' });
      }
      return new Map([...namesByKey].map(([name, key]) => [name, previews.get(key)]));
    }
    chatRowHeight() {
      return this.nativeRowHeight || 64;
    }
    backfillFooterLabel(state: BackfillState | null) {
      if (this.loadingMore) return 'Loading more matches…';
      if (state?.rateLimited) return 'Paused for Reddit’s rate limit…';
      return state?.watermark! > 0
        ? `Searching older messages (back to ${C().dayLabel(state!.watermark)})…`
        : 'Searching older messages…';
    }
    makeItems(peopleRecords?: ChatRecord[] | null) {
      if (this.suspended || this.destroyed || this.queryPending) return;
      if (this.panel.hidden) {
        this.setItems([]);
        return;
      }
      const picker = this.valuePicker();
      if (!picker && C().parseQuery(this.queryValue()).invalid) {
        this.setItems([]);
        return;
      }
      if (picker) {
        const choices = this.valueChoices(),
          previews = this.groupPreviewsForSenders(
            choices.filter((choice) => !choice.chat).map((choice) => choice.name)
          );
        const items: Omit<VirtualItem, 'offset' | 'dayIndex' | 'lastMessageIndex'>[] = choices.map(
          (choice) => {
            const preview = choice.chat ? null : previews.get(choice.name) || null;
            const rich = choice.chat
              ? this.chatPreview(choice.chat) || choice.chat.accountUnavailable || request(choice.chat)
              : preview;
            return {
              kind: 'value',
              record: choice,
              key: 'value:' + choice.token,
              preview,
              height: rich ? this.chatRowHeight(choice.chat) : 52
            };
          }
        );
        if (!choices.length) items.push({ kind: 'empty', height: 160 });
        this.setItems(items);
        return;
      }
      const items: Omit<VirtualItem, 'offset' | 'dayIndex' | 'lastMessageIndex'>[] = [],
        people = this.scope === 'messages' ? [] : peopleRecords || this.people(),
        parametersKey = JSON.stringify(this.parameters()),
        visibleHits = this.appliedKey === parametersKey ? this.savedHits : [],
        activeBf = this.activeBackfillState(),
        bs = activeBf?.bs || null,
        backfillRunning = bs?.state === 'running';
      this.visiblePeopleCount = people.length;
      this.visibleMessageCount = visibleHits.length;
      if (
        !this.input.value &&
        !this.filtersActive() &&
        this.scope !== 'messages' &&
        this.focused &&
        this.recent.length
      ) {
        items.push({ kind: 'heading', text: 'Recent searches', height: 32 });
        for (const query of this.recent)
          items.push({ kind: 'recent', query, key: 'recent:' + query, height: 42 });
      }
      if (this.scope !== 'messages') {
        if (this.searchingMode() && this.scope === 'all')
          items.push({ kind: 'heading', text: `People · ${people.length}`, height: 32 });
        for (const record of people)
          items.push({ kind: 'chat', record, key: 'chat:' + record.id, height: this.chatRowHeight(record) });
      }
      if (this.searchingMode() && this.scope !== 'people') {
        const headingPlus = Boolean(
          bs && (bs.state === 'running' || bs.state === 'paused') && this.savedTotal > 0
        )
          ? '+'
          : '';
        if (this.scope === 'all')
          items.push({
            kind: 'heading',
            text: `Messages · ${this.countKey === parametersKey ? this.savedTotal.toLocaleString() + headingPlus : '…'}`,
            height: 32
          });
        let lastDay: string | null = null;
        for (const record of visibleHits) {
          const chat: ChatRecord = this.cache.get(record.roomId!) || {
            id: record.roomId!,
            name: 'Saved conversation'
          };
          const day = C().dayKey(record.timestamp!);
          if (this.sort !== 'relevant' && day !== lastDay) {
            items.push({
              kind: 'day',
              text: C().dayLabel(record.timestamp!),
              height: Math.max(28, parseFloat(this.nativeAppearance?.['--rcs-row-time-line-height']!) || 28)
            });
            lastDay = day;
          }
          items.push({
            kind: 'message',
            chat,
            record,
            key: 'message:' + record.roomId + ':' + record.id,
            height: this.messageRowHeight(chat, record)
          });
        }
        if (this.hasMore && this.appliedKey === parametersKey)
          items.push({ kind: 'more', key: 'more', height: 44 });
        if (visibleHits.length && (this.loadingMore || backfillRunning)) {
          items.push({
            kind: 'loading-more',
            key: 'loading-more',
            text: this.backfillFooterLabel(bs),
            height: this.chatRowHeight() * 2 + 28
          });
        }
      }
      if (
        (this.scope === 'people'
          ? !people.length
          : this.scope === 'messages'
            ? !visibleHits.length
            : !people.length && (!this.searchingMode() || !visibleHits.length)) &&
        !(this.searching && !this.cache.size)
      )
        items.push({ kind: 'empty', height: 200 });
      this.setItems(items);
    }
    time(value: RCSTimestamp | null | undefined, { message = false } = {}) {
      const known = Boolean(value) && Number.isFinite(new Date(value!).getTime()),
        el = make(
          'time',
          'row-time',
          known ? (message ? C().messageTime(value!, { sort: this.sort }) : C().compactTime(value!)) : ''
        );
      el.title = C().fullTimestamp(known ? value! : NaN);
      if (known) el.dateTime = new Date(value!).toISOString();
      return el;
    }
    avatar(chat: { name?: string; avatar?: string }, key: string) {
      const raw = typeof chat.avatar === 'string' && /^https:\/\//.test(chat.avatar) ? chat.avatar : '';
      const source = (() => {
        if (!raw) return '';
        try {
          const u = new URL(raw);
          if (
            u.hostname === 'i.redd.it' &&
            /^\/snoovatar\/avatars\/[0-9a-z_-]+\.png$/i.test(u.pathname) &&
            !/-headshot\.png$/i.test(u.pathname)
          ) {
            u.pathname = u.pathname.replace(/\.png$/i, '-headshot.png');
            u.search = '';
            return u.href;
          }
        } catch {}
        return raw;
      })();
      if (!source) {
        const el = make(
          'span',
          'avatar initials',
          String(chat.name || '?')
            .split(/[\s_-]+/)
            .slice(0, 2)
            .map((part) => part[0])
            .join('')
            .toUpperCase()
        );
        el.setAttribute('aria-hidden', 'true');
        return el;
      }
      const cached = this.imageCache.get(key);
      if (cached?.source === source) {
        this.imageCache.delete(key);
        this.imageCache.set(key, cached);
        return cached.element;
      }
      const snoo = /\/snoovatar\/avatars\/|redditstatic\.com\/avatars\//i.test(source),
        element = make('img', 'avatar' + (snoo ? ' avatar-snoovatar' : ''));
      element.alt = '';
      element.width = 32;
      element.height = 32;
      element.loading = 'lazy';
      element.referrerPolicy = 'no-referrer';
      if (source !== raw)
        element.addEventListener(
          'error',
          () => {
            if (element.src === source) element.src = raw;
          },
          { once: true }
        );
      element.src = source;
      this.imageCache.set(key, { source, element });
      while (this.imageCache.size > 160) this.imageCache.delete(this.imageCache.keys().next().value!);
      return element;
    }
    mediaResized(record: RCSMediaRecord) {
      if (this.destroyed || this.suspended) return;
      this.changedMedia ||= new Set();
      this.changedMedia.add('message:' + record.roomId + ':' + record.id);
      if (this.mediaFrame) return;
      this.mediaFrame = requestAnimationFrame(() => {
        this.mediaFrame = 0;
        if (this.destroyed || this.suspended || this.queryPending) return;
        this.invalidateMediaMeasurements();
        this.renderWindow();
      });
    }
    invalidateMediaMeasurements() {
      for (const item of this.items)
        if (this.changedMedia!.has(item.key!)) this.messageHeights.delete(item.renderKey!);
      this.changedMedia!.clear();
      this.renderedWindow = '';
    }
    messageRowHeight(chat: ChatRecord, record: RCSMessageRecord = {}) {
      const prefix = C().messageSender(record, chat).prefix,
        length = prefix.length + (record.searchPreview?.length || record.text?.length || 0);
      return Math.max(
        this.nativeRowHeight || 64,
        record.attachmentType === 'image'
          ? 48 +
              ((globalThis.RCSMediaPreview as RCSMediaPreviewApi | undefined)?.fitSize({
                width: record.attachmentWidth,
                height: record.attachmentHeight
              }).height || 64) +
              (prefix ? 22 : 0)
          : length > 80
            ? 96
            : length > 32
              ? 80
              : 64
      );
    }
    marked(
      record: RCSMessageRecord,
      chat: ChatRecord | Record<string, never> = this.cache.get(record.roomId || this.room!) || {},
      excerpt: { text: string; ranges?: RCSRange[] } = C().searchExcerpt(record, this.queryValue(), {
        wholeWord: this.wholeWord,
        max: this.snippetMax || 60
      })
    ) {
      if (record.attachmentType === 'image' && this.mediaView)
        return this.mediaView.render(record, {
          owner: this.owner,
          prefix: C().messageSender(record, chat).prefix
        });
      const el = make('span', 'snippet');
      if (record.searchPreview?.link ?? /(?:https?:\/\/|www\.)/i.test(record.text!))
        el.classList.add('link-snippet');
      const sender = C().messageSender(record, chat);
      if (sender.prefix) el.append(make('span', sender.self ? 'you-prefix' : 'sender-prefix', sender.prefix));
      let at = 0;
      for (const [start, end] of excerpt.ranges!) {
        el.append(
          document.createTextNode(excerpt.text.slice(at, start)),
          make('mark', '', excerpt.text.slice(start, end))
        );
        at = end;
      }
      el.append(document.createTextNode(excerpt.text.slice(at)));
      return el;
    }
    messageRow(record: RCSMessageRecord, chat: ChatRecord) {
      const el = make('div', 'message-result');
      const open = button('', 'message-open', () => {
        this.active = 'message:' + record.roomId + ':' + record.id;
        this.renderWindow();
        this.openMessage(record);
      });
      const sender = C().messageSender(record, chat),
        snippet: { text: string; ranges?: RCSRange[] } =
          record.attachmentType === 'image'
            ? {
                text: (globalThis.RCSMediaPreview as RCSMediaPreviewApi | undefined)?.label(record) || 'Image'
              }
            : C().searchExcerpt(record, this.queryValue(), {
                wholeWord: this.wholeWord,
                max: this.snippetMax || 60
              });
      open.setAttribute(
        'aria-label',
        `${sender.label} sent: ${snippet.text}. In ${chat.name || 'Saved conversation'}. ${C().fullTimestamp(record.timestamp!)}. Open message.`
      );
      const person = { ...chat, avatar: chat.avatar || (!sender.group && !sender.self ? record.avatar : '') };
      open.append(this.avatar(person, 'message:' + record.roomId + ':' + record.id));
      const copy = make('span', 'message-copy row-main'),
        heading = make('span', 'message-heading row-top');
      const name = make('span', 'message-name row-title', chat.name || 'Saved conversation');
      name.title = name.textContent;
      const unavailable = Boolean(
          (chat.accountUnavailable && !sender.group) || (record.authorUnavailable && !sender.self)
        ),
        title = make('span', 'message-identity');
      title.append(name);
      if (unavailable) {
        const marker = accountMarker(sender.group ? '' : chat.accountState),
          label = sender.group ? 'Unavailable sender: ' + sender.label : marker.label,
          badge = make('span', 'unavailable-marker');
        badge.title =
          label +
          ' · ' +
          marker.detail.split(' · ')[1] +
          (chat.historicalName || record.authorHistorical ? ' · Retained identity' : '');
        badge.setAttribute('role', 'img');
        badge.setAttribute('aria-label', label);
        badge.append(markerIcon(sender.group ? accountMarker('') : marker));
        title.append(badge);
        open.setAttribute('aria-label', open.getAttribute('aria-label') + ' ' + label + '.');
      }
      heading.append(title, this.time(record.timestamp, { message: true }));
      copy.append(heading, this.marked(record, chat, snippet));
      open.append(copy);
      el.append(open);
      return el;
    }
    chatRow(
      chat: ChatRecord,
      key: string,
      select?: (event: MouseEvent) => void,
      query = this.input.value,
      overridePreview?: MessagePreview | null
    ) {
      const summary = overridePreview !== undefined ? overridePreview : this.chatPreview(chat),
        el = button(
          '',
          'result-row chat-result' + (unread(chat) ? ' unread' : ''),
          select ||
            (() => {
              this.active = 'chat:' + chat.id;
              this.openChat(chat);
            })
        );
      el.setAttribute('aria-label', `Open ${chat.name}${unread(chat) ? ', unread' : ''}`);
      el.append(this.avatar(chat, key));
      const main = make('span', 'row-main'),
        top = make('span', 'row-top');
      const title = make('span', 'row-title');
      title.title = chat.name;
      const excerpt = C().excerpt(chat.name, query, { max: 38, shortTermsWholeWord: false });
      let at = 0;
      for (const [start, end] of excerpt.ranges) {
        title.append(
          document.createTextNode(excerpt.text.slice(at, start)),
          make('mark', '', excerpt.text.slice(start, end))
        );
        at = end;
      }
      title.append(document.createTextNode(excerpt.text.slice(at)));
      top.append(
        title,
        this.time(Math.max(timestamp(chat), timestamp(this.summaries?.get(chat.id)), timestamp(summary)))
      );
      if (unread(chat)) {
        const dot = make('span', 'unread-dot');
        dot.setAttribute('aria-label', 'Unread');
        top.append(dot);
      }
      main.append(top);
      const secondary = make('span', 'row-secondary');
      if ((!summary || summary.stale) && overridePreview === undefined) this.wantPreview(chat.id);
      const previewState = !summary && this.previewResults?.get(chat.id);
      if (previewState === 'none' || previewState === 'empty')
        secondary.append(make('span', 'row-snippet', 'No messages yet'));
      if (summary) {
        const groupTag = summary.groupName ? summary.groupName + ' · ' : '';
        if (summary.attachmentType === 'image' && !summary.stale && !groupTag && this.mediaView) {
          const media = this.mediaView.render(summary, {
            owner: this.owner,
            compact: true,
            prefix: C().messageSender(summary, chat).prefix
          });
          media.classList.add('row-image-preview');
          secondary.append(media);
        } else {
          const body = previewBodyText(summary),
            prefix = groupTag || C().messageSender(summary, chat).prefix,
            snippet = make('span', 'row-snippet', prefix + body);
          secondary.append(snippet);
        }
      }
      if (chat.accountUnavailable || request(chat) || !direct(chat)) {
        const marker = chat.accountUnavailable ? accountMarker(chat.accountState, chat.historicalName) : null,
          meta = make('span', 'row-meta', marker ? '' : request(chat) ? 'Request' : 'Group');
        meta.title = marker ? marker.detail : request(chat) ? 'Request pending' : 'Group chat';
        if (marker) {
          meta.classList.add('unavailable-marker');
          meta.setAttribute('role', 'img');
          meta.setAttribute('aria-label', marker.label);
          meta.append(markerIcon(marker));
        }
        secondary.append(meta);
      }
      if (secondary.childNodes.length) main.append(secondary);
      el.append(main);
      return el;
    }
    buildItem(item: VirtualItem) {
      let el: HTMLElement;
      if (item.kind === 'chat') el = this.chatRow(item.record as ChatRecord, item.key!);
      else if (item.kind === 'value')
        el = this.valueRow(
          item.record as SenderChoice,
          item.key!,
          (item.record as SenderChoice).chat ? undefined : item.preview
        );
      else if (item.kind === 'message') el = this.messageRow(item.record as RCSMessageRecord, item.chat!);
      else if (item.kind === 'recent') {
        el = make('div', 'recent-row');
        el.append(
          button(
            item.query!,
            '',
            () => {
              this.input.value = item.query!;
              this.invalidate();
              this.input.focus({ preventScroll: true });
            },
            'history'
          ),
          icon('Remove recent search ' + item.query, 'close', () => {
            this.recent = this.recent.filter((value) => value !== item.query);
            this.writeRecent();
            this.makeItems();
            this.renderWindow();
          })
        );
      } else if (item.kind === 'heading' || item.kind === 'day')
        el = make(
          item.kind === 'day' ? 'h3' : 'h2',
          item.kind === 'day' ? 'day-heading' : 'recent-heading',
          item.text
        );
      else if (item.kind === 'hint') el = make('p', 'recent-hint', item.text);
      else if (item.kind === 'more')
        el = button(
          this.loadingMore ? 'Loading more saved matches…' : 'Load more saved matches',
          'load-more control-pill',
          () => this.searchSaved(true)
        );
      else if (item.kind === 'loading-more') el = loadingMoreFooter(item.text || 'Searching older messages…');
      else {
        const activeBf = this.activeBackfillState(),
          bs = activeBf?.bs || null,
          pausedOlder = Boolean(this.scope !== 'people' && !this.searchError && bs?.state === 'paused'),
          wm = pausedOlder && bs!.watermark > 0 ? C().dayLabel(bs!.watermark) : '',
          checkingCache =
            this.scope !== 'people' &&
            (this.importing || this.backfillState?.state === 'running') &&
            !this.searchError;
        if (checkingCache) this.emptyShownFor = this.emptyKey();
        el = make('div', 'empty-state');
        el.append(
          svg('search'),
          make(
            'h2',
            '',
            checkingCache
              ? this.backfillState?.state === 'running'
                ? 'No matches yet'
                : 'No saved matches yet'
              : pausedOlder
                ? 'No newer matches yet'
                : this.searchError
                  ? 'Saved search unavailable'
                  : this.valuePicker()
                    ? 'No matching people'
                    : this.scope === 'people'
                      ? 'No chats found'
                      : this.searchingMode()
                        ? 'No messages match'
                        : 'No conversations saved yet'
          ),
          make(
            'p',
            '',
            this.searchError ||
              (checkingCache
                ? this.backfillState?.state === 'running'
                  ? 'Searching older messages across your chats. Results appear as messages are found.'
                  : 'Checking Reddit’s local cache. Results appear as messages are saved.'
                : pausedOlder
                  ? wm
                    ? `Searched back to ${wm}. Continue searching to check older messages.`
                    : 'Continue searching to check older messages.'
                  : this.filtersActive()
                    ? 'Try removing a filter or searching another phrase.'
                    : this.input.value
                      ? 'Try a different name or fewer search terms.'
                      : 'Your accessible conversations will appear here.')
          )
        );
        if (pausedOlder)
          el.append(
            button('Search older messages', 'control-pill', () =>
              this.syncBackfill({ continueRun: true, maxRequests: 300 })
            )
          );
        if (this.filtersActive())
          el.append(
            button('Clear filters', 'control-pill', () => {
              this.queryState?.clear();
              this.chatType = this.filter = this.from = 'all';
              this.sort = 'newest';
              this.wholeWord = false;
              this.datePicker?.reset();
              this.invalidate();
            })
          );
      }
      if (item.key) {
        el.dataset.key = item.key;
        el.classList.toggle('keyboard-focus', item.key === this.active);
        const selected =
          item.kind === 'chat' && this.selectedRoomId
            ? (item.record as ChatRecord).id === this.selectedRoomId
            : item.key === this.selectedKey;
        el.classList.toggle('selected', selected);
        el.classList.toggle('selection-rail', item.key === this.railKey);
        el.classList.toggle('keyboard-preview', item.key === this.active && this.navigating);
        if (item.kind === 'chat' && selected) el.setAttribute('aria-current', 'page');
        if (item.key === this.active) el.id = 'rcs-active-search-result';
      }
      return el;
    }
    renderItem(item: VirtualItem) {
      if (!item.key) return this.buildItem(item);
      let cached = this.rowCache.get(item.key);
      if (!cached || cached.signature !== item.renderKey) {
        cached = {
          signature: item.renderKey!,
          node: this.buildItem(item),
          wrapper: make('div', 'virtual-item')
        };
        this.rowCache.set(item.key, cached);
      } else {
        this.rowCache.delete(item.key);
        this.rowCache.set(item.key, cached);
      }
      const el = cached.node;
      if (item.kind === 'loading-more') {
        const labelEl = el.querySelector('.loading-more-text');
        if (labelEl && labelEl.textContent !== item.text) labelEl.textContent = item.text!;
        return el;
      }
      el.classList.toggle('keyboard-focus', item.key === this.active);
      const selected =
        item.kind === 'chat'
          ? (item.record as ChatRecord).id === this.selectedRoomId
          : item.key === this.selectedKey;
      el.classList.toggle('selected', selected);
      el.classList.toggle('selection-rail', item.key === this.railKey);
      el.classList.toggle('keyboard-preview', item.key === this.active && this.navigating);
      if (item.kind === 'chat' && selected) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
      if (item.key === this.active) el.id = 'rcs-active-search-result';
      else el.removeAttribute('id');
      while (this.rowCache.size > 160) this.rowCache.delete(this.rowCache.keys().next().value!);
      return el;
    }
    // While older messages are searched (or Reddit's cache is read) and nothing has matched yet, each new batch reruns the
    // saved search. Once "No matches yet" has shown for this query, it stays instead of trading places with skeleton
    // rows (and the scrollbar they bring) on every batch.
    emptyKey() {
      return (
        this.scope +
        '\n' +
        this.queryValue() +
        '\n' +
        JSON.stringify(this.dates || {}) +
        '\n' +
        this.filter +
        '\n' +
        this.chatType +
        '\n' +
        this.from
      );
    }
    holdingEmpty() {
      return Boolean(
        this.emptyShownFor &&
          this.emptyShownFor === this.emptyKey() &&
          this.scope !== 'people' &&
          (this.importing || this.backfillState?.state === 'running') &&
          !(this.visibleMessageCount ?? this.savedHits?.length)
      );
    }
    showLoadingResults() {
      // Reuse one bounded placeholder while input, captures and queries overlap.
      // Cached result nodes remain available for the debounced virtual render.
      if (!this.loadingSkeleton) this.loadingSkeleton = loadingSkeleton();
      if (this.loadingSkeleton.parentNode !== this.results) {
        this.results.replaceChildren(this.loadingSkeleton);
        this.results.scrollTop = 0;
        this.anchoredTop = undefined;
      }
      this.renderedWindow = 'loading';
    }
    renderWindow(measured = false, viewportTop?: number) {
      if (this.destroyed || this.suspended || this.queryPending) return;
      if (C().parseQuery(this.queryValue()).invalid && !this.valuePicker()) {
        this.results.replaceChildren();
        this.renderedWindow = 'invalid';
        return;
      }
      if (
        this.scope !== 'people' &&
        !this.valuePicker() &&
        this.searching &&
        (this.inFlightPositionRevision !== this.positionRevision ||
          this.appliedKey !== this.inFlightKey ||
          !this.savedHits.length) &&
        (this.scope === 'messages' ||
          (this.searchingMode() && !this.visiblePeopleCount) ||
          !this.cache.size) &&
        !this.holdingEmpty()
      ) {
        this.showLoadingResults();
        return;
      }

      this.railKey = this.itemsByKey?.has(this.active)
        ? this.active
        : (this.itemsByKey?.get(this.selectedKey) || this.itemsByKey?.get('chat:' + this.selectedRoomId))
            ?.key || '';
      const top = (
          Number.isFinite(viewportTop)
            ? viewportTop
            : Number.isFinite(this.anchoredTop)
              ? this.anchoredTop
              : this.results.scrollTop
        )!,
        bottom = top + (this.results.clientHeight || 520),
        overscan = 240;
      this.anchoredTop = undefined;
      const lower = (value: number, ends = false) => {
        let lo = 0,
          hi = this.items.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1,
            item = this.items[mid];
          if ((ends ? item.offset + item.height : item.offset) < value) lo = mid + 1;
          else hi = mid;
        }
        return lo;
      };
      const start = Math.min(lower(top! - overscan, true), Math.max(0, this.items.length - 1)),
        end = lower(bottom + overscan);
      const signature = `${this.itemsRevision}:${start}:${end}:${this.active}:${this.selectedKey}:${this.selectedRoomId || ''}:${this.navigating}`;
      if (this.renderedWindow === signature) {
        this.syncActiveDescendant();
        return;
      }
      this.renderedWindow = signature;
      const wanted: HTMLElement[] = [],
        visible = this.items.slice(start, end),
        spacer = (height: number) => {
          const el = make('div', 'virtual-spacer');
          el.style.height = height + 'px';
          el.setAttribute('aria-hidden', 'true');
          return el;
        };
      const day =
        this.sort === 'relevant' || visible[0]?.kind === 'day' ? null : this.items[visible[0]?.dayIndex];
      // Keep the scroll track tall while reconciling nodes; browsers clamp
      // scrollTop if spacers disappear before their replacements are mounted.
      this.topSpacer ||= spacer(0);
      this.bottomSpacer ||= spacer(0);
      this.bottomSpacer.style.height =
        Math.max(this.totalHeight, parseFloat(this.bottomSpacer.style.height) || 0) + 'px';
      if (!this.bottomSpacer.isConnected) this.results.append(this.bottomSpacer);
      this.topSpacer.style.height = Math.max(0, (visible[0]?.offset || 0) - (day?.height || 0)) + 'px';
      wanted.push(this.topSpacer);
      if (day) {
        this.carriedDay ||= make('h3', 'day-heading carried-day');
        this.carriedDay.textContent = day.text!;
        this.carriedDay.style.height = day.height + 'px';
        wanted.push(this.carriedDay);
      }
      this.dayRows ||= new Map();
      for (const item of visible) {
        if (item.kind === 'day') {
          const key = item.text + ':' + item.offset;
          let heading = this.dayRows.get(key);
          if (!heading) {
            heading = this.buildItem(item);
            this.dayRows.set(key, heading);
          }
          heading.style.height = item.height + 'px';
          wanted.push(heading);
          continue;
        }
        const content = this.renderItem(item),
          row = this.rowCache.get(item.key!)?.wrapper || make('div', 'virtual-item');
        row.style.height = item.height + 'px';
        row.dataset.itemKind = item.kind;
        if (row.firstChild !== content) row.replaceChildren(content);
        if (item.kind === 'day') {
          const heading = row.firstChild as HTMLElement;
          heading.style.height = item.height + 'px';
          wanted.push(heading);
        } else wanted.push(row);
      }
      while (this.dayRows.size > 80) this.dayRows.delete(this.dayRows.keys().next().value!);
      const last = visible.at(-1);
      const tail = last ? this.totalHeight - last.offset - last.height : 0;
      wanted.push(this.bottomSpacer);
      const keep = new Set<Element>(wanted);
      for (const child of [...this.results.children]) if (!keep.has(child)) child.remove();
      let position = this.results.firstChild;
      for (const child of wanted) {
        if (child !== position) this.results.insertBefore(child, position);
        position = child.nextSibling;
      }
      this.bottomSpacer.style.height = tail + 'px';
      if (Math.abs(this.results.scrollTop - top!) > 0.5) this.results.scrollTop = top!;
      this.lastScrollTop = this.results.scrollTop;
      this.syncActiveDescendant();
      this.reportVisibleAccounts(visible);
      if (!measured) this.measureMessageRows(visible, top!);
    }
    // Only people whose rows are drawn are looked up; the page world decides what still needs a request.
    reportVisibleAccounts(visible: VirtualItem[]) {
      const ids: string[] = [];
      for (const item of visible) {
        const chat =
          item.kind === 'chat'
            ? (item.record as ChatRecord)
            : item.kind === 'message'
              ? item.chat
              : item.kind === 'value'
                ? (item.record as SenderChoice)?.chat
                : null;
        if (
          chat?.accountUnavailable &&
          chat.historicalName &&
          !chat.accountState &&
          direct(chat) &&
          chat.participantIds?.length === 1
        )
          ids.push(chat.participantIds[0]);
      }
      (globalThis.RCSDirectory as RCSDirectorySearchApi | undefined)?.classify?.('search', ids);
    }
    measureMessageRows(visible: VirtualItem[], scrollTop: number) {
      const updates = new Map<string, number>();
      for (const item of visible) {
        if (item.kind !== 'message' || this.messageHeights.has(item.renderKey!)) continue;
        const height = Math.ceil(this.rowCache.get(item.key!)?.node.getBoundingClientRect().height || 0);
        if (!height) continue;
        this.messageHeights.delete(item.renderKey!);
        this.messageHeights.set(item.renderKey!, height);
        (this.keyHeights ||= new Map()).delete(item.key!);
        this.keyHeights.set(item.key!, height);
        if (height !== item.height) updates.set(item.key!, height);
      }
      while (this.messageHeights.size > 320)
        this.messageHeights.delete(this.messageHeights.keys().next().value!);
      while (this.keyHeights?.size! > 2000) this.keyHeights!.delete(this.keyHeights!.keys().next().value!);
      if (!updates.size) return;
      const anchor = this.items.find((item) => item.offset + item.height > scrollTop),
        within = anchor ? scrollTop - anchor.offset : 0;
      let offset = 0;
      for (const item of this.items) {
        item.offset = offset;
        item.height = updates.get(item.key!) || item.height;
        offset += item.height;
      }
      this.totalHeight = offset;
      this.itemsStamp = '';
      this.itemsRevision!++;
      this.renderedWindow = '';
      let nextTop = scrollTop;
      if (anchor) {
        const next = this.items.find(
          (item) => item.key === anchor.key && item.kind === anchor.kind && item.text === anchor.text
        );
        if (next) nextTop = Math.max(0, next.offset + within);
      }
      if (this.revealAfterMeasure) {
        const active = this.items.find((item) => item.key === this.active);
        if (active) nextTop = this.revealOffset(active, nextTop);
      }
      // Commit the new track before applying the corrected viewport offset.
      this.renderWindow(true, nextTop);
    }
    syncActiveDescendant() {
      if (!this.suggestions.hidden && this.suggestionIndex >= 0)
        this.input.setAttribute('aria-activedescendant', 'rcs-suggestion-' + this.suggestionIndex);
      else if (this.active && this.shadow.getElementById('rcs-active-search-result'))
        this.input.setAttribute('aria-activedescendant', 'rcs-active-search-result');
      else this.input.removeAttribute('aria-activedescendant');
    }
    move(direction: number) {
      if (this.panel.hidden) {
        this.searchDismissed = false;
        this.focused = true;
        this.panel.hidden = false;
        this.render();
      }
      if (this.loadingSkeleton?.parentNode === this.results) {
        this.pendingNavigation = direction > 0 ? 'ArrowDown' : 'ArrowUp';
        return;
      }
      this.pendingNavigation = '';
      const items = this.items.filter((item) => item.key && item.kind !== 'loading-more');
      if (!items.length) return;
      const index = items.findIndex((item) => item.key === this.active),
        item =
          items[
            Math.max(
              0,
              Math.min(
                items.length - 1,
                index < 0 ? (direction > 0 ? 0 : items.length - 1) : index + direction
              )
            )
          ];
      this.active = item.key!;
      this.navigating = true;
      this.revealAfterMeasure = true;
      this.revealItem(item);
      this.renderWindow();
      this.revealAfterMeasure = false;
      const row = this.shadow.getElementById('rcs-active-search-result');
      (row?.matches('button') ? row : row?.querySelector('button'))?.focus({ preventScroll: true });
    }
    revealItem(item: VirtualItem) {
      this.results.scrollTop = this.revealOffset(item, this.results.scrollTop);
    }
    revealOffset(item: VirtualItem, top: number) {
      const height = this.results.clientHeight || 520;
      let inset = 0;
      if (item.kind === 'message' && this.sort !== 'relevant') {
        for (let i = this.items.indexOf(item) - 1; i >= 0; i--) {
          if (this.items[i].kind === 'day') {
            inset = this.items[i].height;
            break;
          }
        }
      }
      if (item.offset < top + inset) return Math.max(0, item.offset - inset);
      if (item.offset + item.height > top + height)
        return item.offset + Math.min(height, item.height) - height;
      return top;
    }
    onKey(event: KeyboardEvent) {
      if (event.key === 'Enter' && this.suggestionsAtBoundary && this.suggestionIndex < 0)
        this.closeSuggestions();
      if (this.datePicker?.open && this.datePicker.element.contains(event.target as Node)) return;
      if (event.key === 'Escape' && !this.popover.hidden) {
        event.preventDefault();
        event.stopPropagation();
        this.dismissFilterLayer();
        return;
      }
      if (
        event.target === this.input &&
        event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        (event.code === 'Space' || event.key === ' ')
      ) {
        event.preventDefault();
        event.stopPropagation();
        this.suggest({ explicit: true });
        return;
      }
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (!this.suggestions.hidden && ['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') {
          this.dismissSuggestions();
          return;
        }
        if (event.key === 'Enter') {
          this.acceptSuggestion(Math.max(0, this.suggestionIndex));
          return;
        }
        const options = [...this.suggestions.querySelectorAll('[role=option]')];
        this.suggestionIndex =
          (this.suggestionIndex + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
        for (const [index, option] of options.entries())
          option.setAttribute('aria-selected', String(index === this.suggestionIndex));
        this.input.setAttribute('aria-activedescendant', options[this.suggestionIndex].id);
        return;
      }
      if (event.target === this.input && event.key === '/' && !this.input.value) {
        event.preventDefault();
        event.stopPropagation();
        this.suggest({ explicit: true });
        return;
      }
      if (event.key === 'Escape' && !this.roomOnly) {
        event.preventDefault();
        event.stopPropagation();
        this.dismissSearch();
        return;
      }
      if (
        (event.target as HTMLElement | null)?.dataset.scope &&
        ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)
      ) {
        event.preventDefault();
        const values = ['people', 'all', 'messages'],
          index = values.indexOf(this.scope),
          next =
            event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? 2
                : (index + (event.key === 'ArrowRight' ? 1 : 2)) % 3;
        this.setScope(values[next]);
        this.scopeButtons[this.scope].focus({ preventScroll: true });
        return;
      }
      if (event.key === 'Escape') {
        if (this.datePicker?.open) return;
        if (this.valuePicker()) {
          event.preventDefault();
          this.senderPickerDismissed = true;
          this.panel.hidden = true;
          this.dismissSuggestions();
          return;
        }
        if (this.datePicker?.open) return;
        if (!this.popover.hidden) {
          event.preventDefault();
          this.closeMenu(true);
          return;
        }
        event.preventDefault();
        this.clearQuery();
        return;
      }
      if (!this.popover.hidden && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
        event.preventDefault();
        const buttons = [...this.popover.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')],
          index = buttons.indexOf(this.shadow.activeElement as HTMLButtonElement);
        buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus({
          preventScroll: true
        });
        return;
      }
      if (event.target === this.input && event.key === 'Enter' && !this.valuePicker()) {
        const before = this.queryState.filters.length,
          draft = this.queryState.ingestDraft(this.input.value, { commit: true });
        if (draft !== this.input.value || this.queryState.filters.length !== before) {
          event.preventDefault();
          this.setQuery(draft);
          return;
        }
      }
      if (
        event.target === this.input &&
        event.key === 'ArrowDown' &&
        this.suggestions.hidden &&
        !this.valuePicker() &&
        !this.input.value.trim() &&
        (this.panel.hidden || !this.items.some((item) => item.key && item.kind !== 'loading-more'))
      ) {
        event.preventDefault();
        event.stopPropagation();
        this.suggest({ explicit: true });
        return;
      }
      const inResults = this.results.contains(event.target as Node);
      if (
        event.target !== this.input &&
        !inResults &&
        !((event.target as HTMLElement | null)?.dataset.scope && event.key === 'ArrowDown')
      )
        return;
      if (['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        if (this.queryPending && (this.valuePicker() || this.scope === 'people')) {
          clearTimeout(this.queryTimer);
          this.queryPending = false;
          this.invalidate();
          if (event.key === 'Enter') this.activateFirst();
          else this.move(event.key === 'ArrowDown' ? 1 : -1);
          return;
        }
        if (this.queryPending) {
          clearTimeout(this.queryTimer);
          this.queryPending = false;
          this.pendingNavigation = event.key;
          this.invalidate();
          if (event.key !== 'Enter') this.move(event.key === 'ArrowDown' ? 1 : -1);
          return;
        }
        if (event.key === 'Enter') {
          const item = this.items.find((item) => item.key === this.active);
          if (!item) {
            this.activateFirst();
          } else if (item.kind === 'value') this.selectValue(item.record as SenderChoice);
          else if (item.kind === 'chat') this.openChat(item.record as ChatRecord);
          else if (item.kind === 'message') this.openMessage(item.record as RCSMessageRecord);
          else if (item.kind === 'recent') {
            this.input.value = item.query!;
            this.invalidate();
          } else if (item.kind === 'more') this.searchSaved(true);
        } else this.move(event.key === 'ArrowDown' ? 1 : -1);
      }
    }
    activateFirst() {
      const item = this.items.find((item) =>
        ['value', 'chat', 'message', 'recent', 'more'].includes(item.kind)
      );
      if (!item) return;
      this.active = item.key!;
      if (item.kind === 'value') this.selectValue(item.record as SenderChoice);
      else if (item.kind === 'chat') this.openChat(item.record as ChatRecord);
      else if (item.kind === 'message') this.openMessage(item.record as RCSMessageRecord);
      else if (item.kind === 'recent') {
        this.input.value = item.query!;
        this.invalidate();
      } else this.searchSaved(true);
    }
    filterCount() {
      return (
        (this.filter !== 'all' ? 1 : 0) +
        (this.chatType && this.chatType !== 'all' ? 1 : 0) +
        (this.effectiveSort() !== 'newest' ? 1 : 0) +
        (this.messageScope()
          ? this.queryState.filters.filter((item) => !['before', 'after'].includes(item.kind)).length +
            (this.from !== 'all' ? 1 : 0)
          : 0)
      );
    }
    updateFilterIndicator() {
      const el = this.controlButtons.filter,
        count = this.filterCount();
      el.dataset.filterCount = (count || '') as string;
      el.classList.toggle('active', count > 0);
      el.setAttribute('aria-pressed', String(count > 0));
      el.title = count ? `Search filters (${count} applied)` : 'Search filters';
      el.setAttribute('aria-label', el.title);
      if (this.roomOnly) this.sync();
    }
    resetMenuFilters() {
      this.filter = this.chatType = this.from = 'all';
      this.sort = 'newest';
      for (const item of [...this.queryState.filters])
        if (!['before', 'after'].includes(item.kind)) this.queryState.remove(item.key);
      this.closeMenu(true);
      this.invalidate();
    }
    filterSectionLabel(section: string) {
      return (
        (
          {
            contains: 'Message contains',
            chatType: 'Chat type',
            status: 'Status',
            sort: 'Sort',
            from: 'From a person',
            tips: 'Search tips'
          } as Record<string, string>
        )[section] || 'Filters'
      );
    }
    showFilterSection(section = '') {
      this.filterSection = section;
      this.popover.setAttribute('aria-label', section ? this.filterSectionLabel(section) : 'Search filters');
      this.popover.replaceChildren();
      this.buildFilters(section);
      this.positionMenu();
      this.popover.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    }
    backToFilters() {
      const section = this.filterSection;
      this.showFilterSection();
      this.popover
        .querySelector<HTMLElement>(`[data-value="${section === 'from' ? 'from:' : section}"]`)
        ?.focus({ preventScroll: true });
    }
    dismissFilterLayer() {
      if (this.filterSection) this.backToFilters();
      else this.closeMenu(true);
    }
    buildFilters(section = '') {
      this.popover.classList.toggle('menu-popover-tips', section === 'tips');
      const header = make('div', 'filter-menu-header'),
        title = make('h3', 'menu-section-title menu-title', this.filterSectionLabel(section)),
        reset = button('Reset', 'menu-reset', () => this.resetMenuFilters());
      reset.setAttribute('aria-label', 'Reset filters');
      reset.title = 'Reset filters; keep search text and dates';
      reset.disabled = !this.filterCount();
      if (section === 'tips') reset.hidden = true;
      if (section) {
        const back = icon('Back to filters', 'chevron', () => this.backToFilters());
        back.classList.add('menu-back');
        header.append(back);
      }
      header.append(title, reset);
      this.popover.append(header);
      const action = (
        value: string,
        label: string,
        shape: string,
        summary?: string,
        active?: unknown,
        run?: () => void
      ) => {
        const el = button('', 'menu-option operator-option', run || (() => this.showFilterSection(value)));
        el.dataset.value = value;
        el.setAttribute('role', 'menuitem');
        el.setAttribute('aria-haspopup', value === 'from:' && !this.roomOnly ? 'listbox' : 'menu');
        el.append(svg(shape), make('span', 'operator-label', label));
        if (summary) el.append(make('span', 'menu-selection', summary));
        el.append(svg('chevron'));
        el.classList.toggle('active', Boolean(active));
        this.popover.append(el);
      };
      const option = (
        row: HTMLElement,
        value: string,
        label: string,
        shape: string,
        active: boolean,
        run: () => void,
        count?: number
      ) => {
        const el = button('', 'menu-choice', run);
        el.dataset.value = value;
        el.setAttribute('role', 'menuitemradio');
        el.setAttribute('aria-checked', String(active));
        el.append(svg(shape), make('span', 'menu-choice-label', label));
        if (Number.isFinite(count)) {
          el.append(make('span', 'menu-option-count', count!.toLocaleString()));
          el.title = `${count!.toLocaleString()} saved ${value.startsWith('has:') ? 'matches' : 'chats'}`;
          el.disabled = count === 0 && !active;
        }
        row.append(el);
        return el;
      };
      const sortOptions = [
          ['newest', 'Newest', 'sort'],
          ['oldest', 'Oldest', 'history'],
          ...(this.messageScope()
            ? [['relevant', 'Relevant', 'search']]
            : [
                ['alphabetical', 'A–Z', 'alphabetical'],
                ['unread', 'Unread first', 'unread']
              ])
        ],
        typeOptions = [
          ['all', 'Any', 'filter'],
          ['direct', 'Direct', 'user'],
          ['groups', 'Groups', 'group']
        ],
        statusOptions = [
          ['all', 'Any', 'filter'],
          ['unread', 'Unread', 'unread'],
          ['requests', 'Requests', 'request'],
          ['unavailable', 'Unavailable', 'unavailable']
        ];
      if (!section) {
        if (this.messageScope()) {
          action('from:', 'From a person', 'user', '', this.senderFilters().length, () =>
            this.roomOnly ? this.showFilterSection('from') : this.insertOperator('from:')
          );
          const selected = this.queryState.filters.find((item) => item.kind === 'has');
          action('contains', 'Message contains', 'file', selected?.label || 'Any', selected);
        }
        if (this.chatScope()) {
          action(
            'chatType',
            'Chat type',
            'group',
            typeOptions.find(([value]) => value === (this.chatType || 'all'))?.[1],
            this.chatType && this.chatType !== 'all'
          );
          action(
            'status',
            'Status',
            'unread',
            statusOptions.find(([value]) => value === this.filter)?.[1],
            this.filter !== 'all'
          );
        }
        action(
          'sort',
          'Sort',
          'sort',
          sortOptions.find(([value]) => value === this.effectiveSort())?.[1],
          this.effectiveSort() !== 'newest'
        );
        action('tips', 'Search tips', 'search');
        return;
      }
      if (section === 'tips') {
        const body = make('div', 'search-tips-body');
        const addGroup = (heading: string, items: SuggestionOption[]) => {
          body.append(make('div', 'search-tips-group-title', heading));
          for (const option of items) {
            const row = make('div', 'menu-option search-tip'),
              copy = make('span', 'search-tip-copy');
            row.append(make('code', 'operator-token', option.token));
            copy.append(
              make('span', 'search-tip-label', option.label),
              make('small', 'search-tip-example', option.example)
            );
            row.append(copy);
            body.append(row);
          }
        };
        if (this.messageScope())
          addGroup(
            'Fields',
            searchOperators.map(([word, label]) => ({
              token: word + ':',
              label,
              example: (
                {
                  from: 'from:alice',
                  has: 'has:image',
                  before: 'before:2026-11-01',
                  after: 'after:2026-10-01'
                } as Record<string, string>
              )[word]
            }))
          );
        addGroup('Combine & exclude', booleanOperators);
        if (!this.messageScope())
          body.append(
            make(
              'p',
              'search-tip-note',
              'People matches chat names. Message fields (from:, has:, before:, after:) work in Messages and All.'
            )
          );
        body.append(
          make(
            'p',
            'search-tip-note',
            'Words use AND. Precedence: NOT, then OR, then AND. Lowercase and/or/not are words. Group field alternatives: (from:alice OR from:bob). Add a positive word when using -exclude. Enter turns simple fields into chips; chips filter the whole query.'
          )
        );
        this.popover.append(body);
        return;
      }
      if (section === 'from') {
        const selected = new Set(this.senderFilters().map((item) => C().normalize(item.value))),
          add = (
            value: string,
            label: string,
            choice: SenderChoice | null,
            active: boolean,
            run: () => void
          ) => {
            const el = button('', 'menu-option room-menu-choice', run);
            el.dataset.value = value;
            el.setAttribute('role', 'menuitemcheckbox');
            el.setAttribute('aria-checked', String(active));
            el.append(
              choice?.avatar
                ? this.avatar({ name: label, avatar: choice.avatar }, 'room-option:' + value)
                : svg(value === 'from:them' ? 'group' : 'user'),
              make('span', 'menu-choice-label', label)
            );
            this.popover.append(el);
          };
        add('all', 'Any', null, !selected.size && this.from === 'all', () => {
          for (const item of this.senderFilters()) this.queryState.remove(item.key!);
          this.from = 'all';
          this.closeMenu();
          this.invalidate();
        });
        for (const choice of this.senderChoices())
          add(
            choice.token,
            choice.name === 'me' ? 'You' : choice.name === 'them' ? 'Other people' : choice.name,
            choice,
            selected.has(C().normalize(choice.name)),
            () => {
              this.closeMenu();
              if (selected.has(C().normalize(choice.name))) {
                this.removeSender(
                  this.senderFilters().find(
                    (item) => C().normalize(item.value) === C().normalize(choice.name)
                  )
                );
                return;
              }
              this.queryState.apply('from', choice.token.slice(5));
              const pending = this.valuePicker();
              this.setQuery(pending ? this.input.value.slice(0, pending.start).trimEnd() : this.input.value);
            }
          );
        return;
      }
      const row = make('div', 'menu-choice-row' + (section === 'contains' ? ' media-choices' : ''));
      this.popover.append(row);
      if (section === 'contains') {
        const counts = this.roomOnly
          ? this.messageFilterCounts?.()
          : this.mediaCountKey === JSON.stringify(this.parameters())
            ? this.savedMediaCounts
            : null;
        option(
          row,
          'has:any',
          'Any',
          'filter',
          !this.queryState.filters.some((item) => item.kind === 'has'),
          () => {
            for (const item of [...this.queryState.filters])
              if (item.kind === 'has') this.queryState.remove(item.key);
            this.closeMenu(true);
            this.invalidate();
          }
        );
        for (const [type, label, shape] of messageTypes) {
          const token = 'has:' + type;
          option(
            row,
            token,
            label,
            shape,
            this.queryState.filters.some((item) => item.key === token),
            () => this.setMessageType(token),
            counts?.[type]
          );
        }
        return;
      }
      const counts =
        (section === 'chatType' || section === 'status') && this.chatScope()
          ? RCSGlobalSearchModel.chatFilterCounts?.(
              this.cache,
              this.scope === 'people' ? this.input.value : '',
              { chatType: this.chatType || 'all', status: this.filter }
            )
          : null;
      const [options, key, totals]: [
        string[][],
        'chatType' | 'filter' | 'sort',
        Record<string, number> | null | undefined
      ] =
        section === 'chatType'
          ? [typeOptions, 'chatType', counts?.types]
          : section === 'status'
            ? [statusOptions, 'filter', counts?.statuses]
            : [sortOptions, 'sort', null];
      for (const [value, label, shape] of options) {
        const el = option(
          row,
          value,
          label,
          shape,
          (key === 'sort' ? this.effectiveSort() : this[key] || 'all') === value,
          () => {
            this[key] = value;
            this.closeMenu(true);
            this.invalidate();
          },
          totals?.[value]
        );
        if (value === 'unavailable')
          el.title =
            'Deleted or suspended accounts. Does not mean blocked.' +
            (totals ? ` ${totals.unavailable} saved chats.` : '');
      }
    }

    valueRow(choice: SenderChoice, key: string, shared?: MessagePreview | null) {
      const chat: ChatRecord = choice.chat || {
          id: choice.token,
          name: choice.name,
          avatar: choice.avatar,
          type: 'direct'
        },
        el = this.chatRow(
          chat,
          key,
          () => this.selectValue(choice),
          this.valuePicker()?.prefix || '',
          choice.chat ? shared : (shared ?? null)
        );
      el.classList.remove('chat-result');
      el.classList.add('sender-result');
      if (!this.roomOnly) {
        el.classList.add('global-sender-result');
        if ((choice.chat ? this.chatPreview(chat) : shared) || chat.accountUnavailable || request(chat))
          el.classList.add('with-preview');
      }
      el.setAttribute('aria-label', `Filter messages ${choice.token}`);
      return el;
    }

    closeSuggestions() {
      this.suggestions.hidden = true;
      this.suggestionIndex = -1;
      this.suggestionOptions = [];
      this.suggestionsAtBoundary = false;
      this.input.removeAttribute('aria-activedescendant');
    }
    dismissSuggestions() {
      const query = this.input.value,
        match = query.match(/(?:^|[\s(])([^\s"]*)$/),
        token = match?.[1] || '';
      this.suggestionDismissedPrefix = query.slice(0, query.length - token.length);
      this.closeSuggestions();
    }
    senderChoices() {
      const own = globalThis.RCSMessages?.getSelfIdentity?.(),
        owner = globalThis.RCSDirectory?.getOwner?.() || this.owner || own?.id,
        ownAvatar =
          (own?.id === owner ? own?.avatar : '') ||
          this.savedHits.find((record) => self(record) && record.avatar)?.avatar ||
          '',
        selfKey = JSON.stringify([owner, ownAvatar]);
      if (this.senderChoicesCache && this.senderSelfKey === selfKey) return this.senderChoicesCache;
      this.senderSelfKey = selfKey;
      const candidates = new Map<string, SenderChoice>(),
        chats = new Map(
          [...this.cache.values()]
            .sort((a, b) => timestamp(b) - timestamp(a))
            .map((record): [string, ChatRecord] => [C().normalize(record.name), record])
            .reverse()
        ),
        add = (name: string | null | undefined, avatar = '') => {
          if (
            typeof name !== 'string' ||
            !name.trim() ||
            name.startsWith('@') ||
            C().normalize(name) === 'you'
          )
            return;
          const key = C().normalize(name);
          if (!candidates.has(key) || avatar)
            candidates.set(key, {
              name: name.trim(),
              avatar: avatar || candidates.get(key)?.avatar || '',
              token: 'from:' + (/\s/.test(name) ? '"' + name.replace(/"/g, '') + '"' : name),
              label: 'From ' + name,
              help: 'Sender in saved conversations',
              chat: chats.get(key)
            });
        };
      for (const record of this.cache.values()) {
        if (direct(record)) add(record.name, record.avatar);
        for (const identity of record.identities || [])
          if (identity.name) add(identity.name, identity.avatar);
        for (const name of record.participants || []) {
          const identity = (record.identities || []).find(
            (person) => C().normalize(person.name) === C().normalize(name)
          );
          add(name, identity?.avatar || '');
        }
      }
      for (const record of this.savedHits) if (!self(record)) add(record.author, record.avatar);
      const choices: SenderChoice[] = [
        {
          token: 'from:me',
          label: 'From me',
          help: 'Messages you sent',
          avatar: ownAvatar,
          icon: ownAvatar ? '' : 'user',
          name: 'me'
        },
        {
          token: 'from:them',
          label: 'From them',
          help: 'Messages other people sent',
          avatar: '',
          icon: 'group',
          name: 'them'
        },
        ...candidates.values()
      ].sort((a, b) =>
        a.name === 'me'
          ? -1
          : b.name === 'me'
            ? 1
            : a.name === 'them'
              ? -1
              : b.name === 'them'
                ? 1
                : timestamp(b.chat) - timestamp(a.chat) || a.name.localeCompare(b.name)
      );
      this.senderChoicesCache = choices;
      return choices;
    }
    suggest({ explicit = false } = {}) {
      const query = this.input.value,
        match = query.match(/(?:^|[\s(])([^\s"]*)$/),
        token = match?.[1] || '',
        prefix = query.slice(0, query.length - token.length),
        normalized = C().normalize(token),
        options: SuggestionOption[] = [];
      if (explicit) {
        this.suggestionDismissedPrefix = null;
        // Message fields (from:, has:, before:, after:) belong to Messages and All, not People.
        if (this.messageScope())
          for (const [word, label, shape] of searchOperators)
            options.push({ token: word + ':', label, icon: shape });
        for (const option of booleanOperators) options.push({ ...option, icon: 'search' });
      } else {
        const hasColonOp = /^(has|before|after):/i.test(token);
        if (this.suggestionDismissedPrefix !== null) {
          if (prefix === this.suggestionDismissedPrefix && !hasColonOp) {
            this.closeSuggestions();
            return;
          }
          this.suggestionDismissedPrefix = null;
        }
        const value = this.messageScope() ? token.match(/^(has|before|after):(.*)$/i) : null;
        if (value) {
          const kind = value[1].toLowerCase(),
            valPrefix = C().normalize(value[2]);
          if (kind === 'has') {
            for (const [type, label, shape] of messageTypes)
              if (type.startsWith(valPrefix) || label.toLowerCase().startsWith(valPrefix))
                options.push({ token: 'has:' + type, label, icon: shape });
          } else {
            options.push({ token: 'Custom', label: 'Choose a date', icon: 'calendar', dateMode: kind });
            const now = new Date(),
              iso = (date: Date) =>
                [
                  date.getFullYear(),
                  String(date.getMonth() + 1).padStart(2, '0'),
                  String(date.getDate()).padStart(2, '0')
                ].join('-'),
              yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1),
              candidates = [
                [iso(now), 'Today'],
                [iso(yesterday), 'Yesterday'],
                [iso(new Date(now.getFullYear(), now.getMonth(), 1)), 'This month'],
                [iso(new Date(now.getFullYear(), 0, 1)), 'This year']
              ];
            if (valPrefix && !C().dateBounds({ from: valPrefix }).invalid)
              candidates.unshift([valPrefix, C().dayLabel(valPrefix + 'T12:00:00')]);
            const seen = new Set();
            for (const [date, label] of candidates)
              if (date.startsWith(valPrefix) && !seen.has(date)) {
                seen.add(date);
                options.push({ token: kind + ':' + date, label, icon: 'calendar' });
              }
          }
        } else if (token && !token.includes(':')) {
          // Preemptively pop up the matching field operator, or an uppercase Boolean of 2+ letters after a term.
          if (this.messageScope())
            for (const [word, label, shape] of searchOperators)
              if (normalized === word) options.push({ token: word + ':', label, icon: shape });
          if (prefix.trim() && token.length >= 2 && /^[A-Z]+$/.test(token)) {
            for (const option of booleanOperators)
              if (/^[A-Z]+$/.test(option.token) && option.token.startsWith(token))
                options.push({ ...option, icon: 'search' });
          }
        }
      }
      if (!options.length) {
        this.closeSuggestions();
        return;
      }
      this.suggestionsAtBoundary = Boolean(explicit);
      this.suggestionPrefix = explicit && !token ? query : prefix;
      this.suggestionOptions = options;
      this.suggestionIndex = -1;
      this.suggestions.hidden = false;
      this.suggestions.replaceChildren();
      for (const [index, option] of options.entries()) {
        const el = button('', 'suggestion-option menu-option operator-option', () =>
          this.acceptSuggestion(index)
        );
        el.id = 'rcs-suggestion-' + index;
        el.setAttribute('role', 'option');
        el.setAttribute('aria-selected', 'false');
        el.append(
          svg(option.icon!),
          make('code', 'operator-token', option.token),
          make('span', 'operator-label', option.label)
        );
        this.suggestions.append(el);
      }
    }
    acceptSuggestion(index: number) {
      const option = this.suggestionOptions![index];
      if (!option) return;
      this.suggestionDismissedPrefix = null;
      this.closeSuggestions();
      if (option.dateMode && this.datePicker) {
        this.pendingDateOperator = { kind: option.dateMode, prefix: this.suggestionPrefix! };
        this.datePicker.show(option.dateMode === 'before' ? 'Before' : 'After');
        this.controlButtons.date?.setAttribute('aria-expanded', 'true');
        return;
      }
      const field = option.token.match(/^(has|before|after):(.+)$/),
        parsed = C().parseQuery(this.input.value);
      if (field && this.queryState && !parsed.hasOperators && !parsed.explicitBoolean) {
        this.queryState.apply(field[1], field[2]);
        this.setQuery(this.suggestionPrefix!);
        this.closeSuggestions();
        return;
      }
      this.setQuery(this.suggestionPrefix + (option.insert ?? option.token));
      if (option.insert) this.closeSuggestions();
    }
    completeDateOperator(selection: RCSDatePickerSelection | undefined) {
      const pending = this.pendingDateOperator;
      if (!pending || !selection?.start) return false;
      this.pendingDateOperator = null;
      this.closeSuggestions();
      const parsed = C().parseQuery(pending.prefix);
      if (this.queryState && !parsed.hasOperators && !parsed.explicitBoolean) {
        this.queryState.apply(pending.kind, selection.start);
        this.setQuery(pending.prefix);
      } else this.setQuery(pending.prefix + pending.kind + ':' + selection.start);
      this.closeSuggestions();
      return true;
    }

    positionMenu() {
      if (this.popover.hidden) return;
      const bar = this.bar?.getBoundingClientRect(),
        trigger = this.controlButtons.filter.getBoundingClientRect();
      if (!bar?.width) return;
      const scale = bar.width / (this.bar.offsetWidth || bar.width) || 1,
        width = bar.width / scale,
        isTips = this.filterSection === 'tips',
        narrowTips = isTips && width <= 360;
      if (narrowTips) {
        this.popover.style.left = '8px';
        this.popover.style.right = '8px';
        this.popover.style.width = 'auto';
      } else {
        this.popover.style.left = '';
        this.popover.style.width = '';
        const menuWidth =
          this.popover.getBoundingClientRect().width / scale || Math.min(isTips ? 320 : 260, width - 16);
        this.popover.style.right =
          Math.min(Math.max(8, width - menuWidth - 8), Math.max(8, (bar.right - trigger.right) / scale)) +
          'px';
      }
      this.popover.style.top = (trigger.bottom - bar.top) / scale + 4 + 'px';
      const containerBottom = this.container?.getBoundingClientRect?.().bottom || 0,
        viewportBottom = globalThis.innerHeight || 0,
        limitBottom =
          containerBottom > 0 && viewportBottom > 0
            ? Math.min(containerBottom, viewportBottom)
            : containerBottom || viewportBottom;
      if (limitBottom > 0 && trigger.bottom > 0) {
        const avail = Math.max(160, Math.floor((limitBottom - trigger.bottom) / scale - 12));
        this.popover.style.maxHeight = Math.min(520, avail) + 'px';
      }
    }
    showMenu(name = 'filter') {
      if (this.searchDismissed && !this.roomOnly) this.open(false);
      this.closeSuggestions();
      if (!this.popover.hidden) {
        this.closeMenu();
        return;
      }
      this.datePicker?.close(false);
      this.menuName = 'filter';
      this.filterSection = '';
      this.popover.hidden = false;
      this.popover.setAttribute('role', 'menu');
      this.popover.setAttribute('aria-label', 'Search filters');
      this.popover.replaceChildren();
      this.buildFilters();
      this.controlButtons.filter.setAttribute('aria-expanded', 'true');
      this.popover.style.left = 'auto';
      this.popover.style.right = '8px';
      this.popover.style.transform = 'none';
      this.positionMenu();
    }
    closeMenu(focus = false) {
      const name = this.menuName;
      this.filterSection = '';
      this.popover.classList.remove('menu-popover-tips');
      this.popover.style.width = '';
      this.popover.style.maxHeight = '';
      this.popover.hidden = true;
      this.menuName = '';
      for (const [key, el] of Object.entries(this.controlButtons))
        if (key !== 'date') el.setAttribute('aria-expanded', 'false');
      if (focus && name) this.controlButtons[name].focus({ preventScroll: true });
    }
    toggleDate() {
      if (this.searchDismissed) this.open(false);
      this.closeSuggestions();
      this.closeMenu();
      if (this.datePicker?.open) this.datePicker.close();
      else this.datePicker?.show();
      this.controlButtons.date?.setAttribute('aria-expanded', String(Boolean(this.datePicker?.open)));
    }

    async openChat(chat: ChatRecord) {
      this.cancelJump();
      this.returnViewport = this.captureViewport();
      this.lastScrollTop = this.results.scrollTop;
      this.navigating = false;
      this.saveRecent();
      this.selectedKey = 'chat:' + chat.id;
      this.selectedRoomId = chat.id;
      this.renderWindow();
      try {
        if (globalThis.RCSData) await RCSData!.request('open', { roomId: chat.id }).promise;
        else {
          const row = this.adapter.conversationNode?.(chat) || chat.element;
          if (!row?.isConnected) throw Error('This conversation cannot be opened yet.');
          (row as HTMLElement).click();
        }
      } catch (error) {
        this.notice = (error as Error).message;
        this.updateControls();
      }
    }
    clearJump() {
      clearTimeout(this.jumpRetry!);
      this.jumpRetry = null;
      this.stopJumpScroll?.();
      this.stopJumpScroll = null;
      this.jumpTask = null;
    }
    cancelJump() {
      this.navigationGeneration = (this.navigationGeneration || 0) + 1;
      this.jumpTask?.cancel?.();
      this.clearJump();
      this.navigationNotice = '';
    }
    highlightMessage(
      record: RCSMessageRecord,
      generation: number,
      attempts = 40,
      nav = this.navigationGeneration
    ) {
      const isCurrent = () =>
        !this.destroyed && generation === this.generation && nav === this.navigationGeneration;
      if (!isCurrent()) return;
      const rooms = [
        ...new Set(
          (this.adapter.chatRoots?.() || []).flatMap((root) =>
            this.adapter.queryAll(this.adapter.selectors.room, root)
          )
        )
      ].filter((room) => this.adapter.roomKey(room) === record.roomId);
      const target = rooms
        .flatMap((room) => this.adapter.messages?.(room, { includeNontext: true }) || [])
        .find((message) => message.id === record.id)?.element;
      if (!target || !this.adapter.revealMessage?.(target, this.queryValue(), {}, isCurrent)) {
        if (attempts > 0)
          this.jumpRetry = setTimeout(
            () => this.highlightMessage(record, generation, attempts - 1, nav),
            100
          );
        else {
          this.clearJump();
          this.navigationNotice = 'Message could not be displayed. Retry opening it.';
          this.updateControls();
        }
        return;
      }
      this.navigating = false;
      this.clearJump();
      this.selectedKey = 'message:' + record.roomId + ':' + record.id;
      this.navigationNotice = '';
      this.updateControls();
      this.renderWindow();
    }
    async openMessage(record: RCSMessageRecord) {
      this.returnViewport = this.captureViewport();
      this.lastScrollTop = this.results.scrollTop;
      this.saveRecent();
      this.cancelJump();
      const generation = this.generation,
        nav = this.navigationGeneration;
      this.stopJumpScroll = this.adapter.watchJumpScroll?.(record.roomId!, () => {
        this.cancelJump();
        this.updateControls();
      });
      this.navigationNotice = 'Opening message…';
      this.updateControls();
      try {
        if (!globalThis.RCSData) throw Error('Native message navigation is unavailable.');
        const task = RCSData!.request(
          'jump',
          { roomId: record.roomId, eventId: record.id, thread: Boolean(record.thread) },
          (progress) => {
            if (this.destroyed || generation !== this.generation || nav !== this.navigationGeneration) return;
            this.navigationNotice = (progress as { label?: string } | undefined)?.label || 'Opening message…';
            this.updateControls();
          }
        );
        this.jumpTask = task;
        await task.promise;
        if (!this.destroyed && generation === this.generation && nav === this.navigationGeneration)
          this.highlightMessage(record, generation, 40, nav);
      } catch (error) {
        if (generation !== this.generation || this.destroyed || nav !== this.navigationGeneration) return;
        this.clearJump();
        this.navigationNotice = (error as Error).message;
        this.updateControls();
      }
    }
    async ensureData(force = false, reconcile = false) {
      if (
        this.contextInvalidated ||
        this.suspended ||
        this.destroyed ||
        this.loading ||
        !globalThis.RCSDirectory ||
        (this.stoppedByUser && !force) ||
        (this.complete && !force && !reconcile) ||
        (globalThis.RCSDirectory as RCSDirectorySearchApi).getStartup?.().pending
      )
        return;
      this.directoryStarted = true;
      this.stoppedByUser = false;
      this.loading = true;
      this.notice = '';
      this.updateControls();
      const generation = this.generation;
      const scheduleProgress = () => {
        if (this.ensureFrame) return;
        this.ensureFrame = requestAnimationFrame(() => {
          this.ensureFrame = 0;
          if (generation !== this.generation || this.destroyed) return;
          this.updateControls();
          if (!this.queryPending && !this.panel.hidden) {
            this.makeItems();
            this.renderWindow();
          }
        });
      };
      const task = (RCSDirectory as RCSDirectorySearchApi).load(force, (progress) => {
        if (generation !== this.generation || this.destroyed) return;
        if (progress?.records?.length) {
          this.senderChoicesCache = null;
          this.cacheVersion = (this.cacheVersion || 0) + 1;
        }
        for (const record of progress?.records || [])
          if (record.id)
            this.cache.set(record.id, { ...this.cache.get(record.id), ...(record as ChatRecord) });
        scheduleProgress();
      });
      this.dataTask = task;
      try {
        const records = await task.promise;
        if (generation !== this.generation || this.destroyed) return;
        this.senderChoicesCache = null;
        this.cacheVersion = (this.cacheVersion || 0) + 1;
        for (const record of records || [])
          if (record.id)
            this.cache.set(record.id, { ...this.cache.get(record.id), ...(record as ChatRecord) });
        this.complete = Boolean(
          (RCSDirectory as RCSDirectorySearchApi).getStartup?.().entry?.directoryComplete
        );
        const owner = RCSDirectory!.getOwner?.();
        if (owner) this.setOwner(owner);
      } catch (error) {
        if (generation === this.generation && !this.destroyed)
          this.notice = this.cache.size
            ? 'Saved conversations available · updates unavailable'
            : (error as Error).message || 'Conversations unavailable';
      } finally {
        cancelAnimationFrame(this.ensureFrame!);
        this.ensureFrame = 0;
        if (this.dataTask === task) {
          this.loading = false;
          this.dataTask = null;
          if (!this.queryPending) this.render();
          else this.updateControls();
        }
      }
    }
    cancelLoad() {
      cancelAnimationFrame(this.ensureFrame!);
      this.ensureFrame = 0;
      this.stoppedByUser = true;
      this.dataTask?.cancel();
      this.dataTask = null;
      this.loading = false;
    }
    clearPreviews() {
      clearTimeout(this.previewTimer!);
      this.previewTimer = null;
      this.previewTried?.clear();
      this.previewResults?.clear();
      this.previewQueue?.clear();
    }
    resetSaved() {
      this.clearPreviews();
      this.returnViewport = this.resumeViewport = this.pendingResumeViewport = null;
      this.stopBackfill(false);
      this.backfillStoppedKey = this.backfillPausedKey = this.backfillDoneKey = this.backfillCoverageKey = '';
      this.backfillTarget = 20;
      this.failedKey = this.searchError = this.cacheError = '';
      this.cacheProgress = null;
      cancelAnimationFrame(this.mediaFrame!);
      this.mediaFrame = 0;
      cancelAnimationFrame(this.ensureFrame!);
      this.ensureFrame = 0;
      this.changedMedia?.clear();
      this.mediaView?.clear();
      this.queryState?.clear();
      this.tabStates = {};
      this.chatType = this.filter = 'all';
      this.sort = 'newest';
      this.savedMediaCounts = null;
      this.mediaCountKey = '';
      this.availableMediaTypes = new Set(['image', 'gif', 'link']);
      this.countKey = '';
      this.appliedKey = '';
      this.senderPickerDismissed = false;
      clearTimeout(this.captureTimer!);
      this.captureTimer = null;
      this.importing = false;
      this.cancelJump();
      this.generation++;
      this.cancelLoad();
      this.owner = '';
      this.savingError = '';
      this.senderChoicesCache = null;
      this.peopleCountCache?.clear();
      this.cacheVersion = (this.cacheVersion || 0) + 1;
      this.stoppedByUser = false;
      if (!this.cache.size) this.directoryStarted = false;
      this.pendingNavigation = '';
      this.closeSuggestions();
      this.recent = [];
      this.savedHits = [];
      this.searchRevision = undefined;
      this.savedTotal = this.savedRooms = 0;
      this.hasMore = false;
      this.appliedKey = '';
      this.inFlightKey = '';
      this.searching = false;
      this.dirty = false;
      this.queued = false;
      this.summaries.clear();
      this.releaseResultWindow();
      this.messageHeights.clear();
      this.keyHeights?.clear();
      this.active = '';
      this.input.removeAttribute('aria-activedescendant');
    }
    destroy() {
      globalThis.RCSFilterRail?.release?.(this.chips);
      this.clearPreviews();
      this.summaries.clear();
      this.returnViewport = this.resumeViewport = this.pendingResumeViewport = null;
      this.stopBackfill(false);
      this.datePicker?.close(false);
      this.menuOutsideGuard?.();
      document.fonts?.removeEventListener?.('loadingdone', this.nativeStyleChange);
      this.nativeThemeObserver?.disconnect();
      this.nativeStyleQueued = false;
      this.mediaView?.clear();
      this.adapter.releaseSearchLayer?.(this.host);
      this.destroyed = true;
      this.cancelJump();
      this.generation++;
      this.cancelLoad();
      clearTimeout(this.captureTimer!);
      clearTimeout(this.queryTimer);
      cancelAnimationFrame(this.scrollFrame!);
      this.scrollFrame = 0;
      cancelAnimationFrame(this.mediaFrame!);
      this.mediaFrame = 0;
      cancelAnimationFrame(this.ensureFrame!);
      this.ensureFrame = 0;
      this.changedMedia?.clear();
      this.savedUnsubscribe?.();
      this.resizeObserver?.disconnect();
      document.removeEventListener('keydown', this.shortcutHandler);
      document.removeEventListener('pointerdown', this.outside);
      document.removeEventListener('focusin', this.focusOutside);
      this.releaseResultWindow();
      this.messageHeights.clear();
      this.host.remove();
    }
  }
  // Adds query tools to the existing room controller without another load loop or subscription.
  UnifiedSearch.decorateMessageControl = function (
    control: RoomControlTarget,
    {
      cache = new Map(),
      adapter = globalThis.RCSAdapter as unknown as RCSAdapterApi
    }: { cache?: Map<string, ChatRecord>; adapter?: RCSAdapterApi } = {}
  ) {
    const tools = Object.create(UnifiedSearch.prototype) as DecoratedRoomTools,
      shadow = control.host.shadowRoot!;
    Object.assign(tools, {
      input: control.input,
      adapter,
      shadow,
      scope: 'messages',
      roomOnly: true,
      filter: 'all',
      from: control.queryOptions?.from || 'all',
      sort: control.queryOptions?.sort || 'newest',
      wholeWord: false,
      savedHits: control.hits || [],
      imageCache: new Map(),
      senderChoicesCache: null,
      active: '',
      menuName: '',
      suggestionIndex: -1,
      composing: false,
      suppressNextSuggest: false,
      suggestionDismissedPrefix: null,
      destroyed: false,
      datePicker: control.datePicker,
      messageFilterCounts: () => control.messageFilterCounts?.(),
      queryState: new RCSGlobalSearchModel.QueryState()
    });
    tools.overlay = make('div', 'query-tools-overlay');
    tools.popover = make('div', 'popover menu-popover');
    tools.popover.hidden = true;
    tools.suggestions = make('div', 'popover operator-suggestions');
    tools.suggestions.hidden = true;
    tools.suggestions.id = 'rcs-room-operator-suggestions';
    tools.suggestions.setAttribute('role', 'listbox');
    tools.suggestions.setAttribute('aria-label', 'Search operators and senders');
    tools.overlay.append(tools.popover, tools.suggestions);
    tools.senderChips = control.appliedFilters || make('div', 'room-applied-filters');
    tools.senderChips.classList.add('sender-chips');
    tools.senderChips.setAttribute('aria-label', 'Applied message filters');
    tools.field = (control.input.closest('.field') || control.input.parentElement) as HTMLDivElement;
    if (control.dateChip && !control.dateChip.querySelector('.applied-filter-icon'))
      control.dateChip.prepend(appliedGlyph('calendar'));
    control.bar.after(tools.senderChips);
    tools.filterButton = icon('Search filters', 'filter', () => {
      tools.sync();
      tools.showMenu('filter');
    });
    tools.filterButton.className = 'icon room-filter-toggle';
    tools.filterButton.dataset.control = 'filter';
    tools.filterButton.setAttribute('aria-haspopup', 'menu');
    tools.filterButton.setAttribute('aria-expanded', 'false');
    tools.controlButtons = { filter: tools.filterButton, date: control.dateToggle! };
    tools.field.append(tools.filterButton);
    if (control.dateToggle) {
      control.dateToggle.className = 'icon room-date-toggle';
      control.dateToggle.replaceChildren(svg('calendar'));
      control.dateToggle.dataset.control = 'date';
      control.dateToggle.setAttribute('aria-label', 'Filter messages by date');
      control.dateToggle.title = 'Filter messages by date';
      control.dateToggle.setAttribute('aria-haspopup', 'dialog');
      tools.field.append(control.dateToggle);
    }
    const style = make(
      'style',
      '',
      (globalThis.RCSUnifiedToolStyles || '') +
        `.room-filter-toggle.active{background:color-mix(in srgb,var(--rcs-accent) 12%,var(--rcs-bg));color:var(--rcs-accent)}`
    );
    shadow.append(style, tools.overlay);
    tools.popover.classList.add('room-filter-menu');
    tools.positionMenu = () => {
      if (tools.popover.hidden || !control.host.getBoundingClientRect) return;
      const host = control.host.getBoundingClientRect(),
        button = tools.filterButton.getBoundingClientRect(),
        scale = host.width / (control.host.offsetWidth || host.width) || 1;
      if (!host.width) return;
      const width = host.width / scale,
        isTips = tools.filterSection === 'tips',
        narrowTips = isTips && width <= 360;
      if (narrowTips) {
        tools.popover.style.left = '8px';
        tools.popover.style.right = '8px';
        tools.popover.style.width = 'auto';
      } else {
        tools.popover.style.left = '';
        tools.popover.style.width = '';
        const menuWidth =
          tools.popover.getBoundingClientRect().width / scale || Math.min(isTips ? 320 : 260, width - 16);
        tools.popover.style.right =
          Math.min(Math.max(8, width - menuWidth - 8), Math.max(8, (host.right - button.right) / scale)) +
          'px';
      }
      tools.popover.style.top = '4px';
      const rootHost = control.host.getRootNode?.()?.host,
        shell = rootHost?.closest?.('rs-room,#resizable') || rootHost,
        shellBottom = shell?.getBoundingClientRect?.().bottom || 0,
        viewportBottom = globalThis.innerHeight || 0,
        limitBottom =
          shellBottom > 0 && viewportBottom > 0
            ? Math.min(shellBottom, viewportBottom)
            : shellBottom || viewportBottom;
      if (limitBottom > 0 && host.bottom > 0) {
        const avail = Math.max(160, Math.floor((limitBottom - host.bottom) / scale - 12));
        tools.popover.style.maxHeight = Math.min(460, avail) + 'px';
      }
    };
    tools.showMenu = (name = 'filter') => {
      if (!tools.popover.hidden && name === 'filter') {
        tools.closeMenu();
        return;
      }
      tools.closeMenu();
      tools.closeSuggestions();
      tools.datePicker?.close(false);
      tools.menuName = 'filter';
      tools.popover.hidden = false;
      tools.popover.setAttribute('role', 'menu');
      tools.filterButton.setAttribute('aria-expanded', 'true');
      tools.showFilterSection(name === 'filter' ? '' : name);
    };
    let previousQuery = tools.queryValue();
    tools.renderValueChoices = () => {
      const pending = tools.valuePicker();
      if (!pending) {
        control.results?.querySelectorAll('.sender-result').forEach((row) => row.remove());
        return false;
      }
      if (!control.results) return false;
      tools.valueOptions = tools.valueChoices();
      const previews = tools.groupPreviewsForSenders(
        tools.valueOptions.filter((choice) => !choice.chat).map((choice) => choice.name)
      );
      control.results.replaceChildren(
        ...tools.valueOptions.map((choice, i) => {
          const row = tools.valueRow(
            choice,
            'room-sender:' + choice.token,
            choice.chat ? undefined : previews.get(choice.name) || null
          );
          row.classList.toggle('keyboard-focus', i === tools.valueIndex);
          row.dataset.valueIndex = i as unknown as string;
          row.style.height = (choice.chat ? tools.chatRowHeight(choice.chat) : 64) + 'px';
          return row;
        })
      );
      if (!tools.valueOptions.length) control.results.append(make('div', 'empty', 'No matching people'));
      control.status.textContent = 'Choose a sender';
      if (control.count) control.count.textContent = '';
      if (control.prev) control.prev.disabled = control.next!.disabled = true;
      return true;
    };
    tools.sync = () => {
      const current = cache.get(control.room);
      if (tools.savedHits !== control.hits || tools.roomRecord !== current) {
        tools.senderChoicesCache = null;
        tools.roomRecord = current;
      }
      tools.savedHits = control.hits || [];
      tools.dates = control.dates || {};
      const dateQuery = C().parseQuery(tools.queryValue()),
        dateActive = Boolean(
          tools.dates.from || tools.dates.to || dateQuery.after.length || dateQuery.before.length
        );
      tools.cache = current ? new Map([[control.room, current]]) : new Map();
      const senders = tools.senderFilters();
      tools.filterButton.dataset.filterCount = (tools.filterCount() || '') as string;
      tools.filterButton.title = tools.filterCount()
        ? `Search filters (${tools.filterCount()} applied)`
        : 'Search filters';
      tools.filterButton.setAttribute('aria-label', tools.filterButton.title);
      tools.filterButton.classList.toggle('active', tools.filterIsActive());
      tools.filterButton.setAttribute('aria-pressed', String(tools.filterIsActive()));
      if (control.dateToggle) {
        control.dateToggle.hidden = false;
        control.dateToggle.classList.toggle('filtered', dateActive);
        control.dateToggle.setAttribute('aria-pressed', String(dateActive));
      }
      tools.renderSenderChips(tools.senderChips);
      tools.senderChips.querySelectorAll('.room-type-chip').forEach((chip) => chip.remove());
      for (const item of tools.queryState.filters.filter((item) => item.kind !== 'from')) {
        const chip = make('span', 'sender-chip room-type-chip');
        chip.append(
          appliedGlyph(filterShape(item.kind, item.value)),
          make('span', 'sender-chip-value', item.label),
          icon('Remove ' + item.value + ' filter', 'close', () => {
            tools.queryState.remove(item.key);
            tools.invalidate();
          })
        );
        tools.senderChips.append(chip);
      }
      if (tools.sort !== 'newest') {
        const chip = make('span', 'sender-chip room-type-chip');
        chip.append(
          appliedGlyph(filterShape('sort', tools.sort)),
          make('span', 'sender-chip-value', tools.sort === 'oldest' ? 'Oldest' : 'Relevant'),
          icon('Remove sort filter', 'close', () => {
            tools.sort = 'newest';
            tools.invalidate();
          })
        );
        tools.senderChips.append(chip);
      }
      if (control.dateChip) {
        control.dateChip.hidden = !(tools.dates.from || tools.dates.to);
        tools.senderChips.append(control.dateChip);
      }
      tools.senderChips.hidden =
        !(tools.queryState.filters.length || tools.sort !== 'newest' || tools.dates.from || tools.dates.to) ||
        control.bar.hidden;
      const add = tools.senderChips.querySelector<HTMLElement>('.control-pill');
      if (add) {
        add.className = 'room-add-sender';
        add.replaceChildren(svg('user'));
        add.setAttribute('aria-label', 'Add sender');
        add.title = 'Add sender';
      }
      tools.field.classList.remove('has-senders');
      tools.positionMenu();
      globalThis.RCSFilterRail?.fit(tools.senderChips);
    };
    tools.invalidate = () => {
      control.resultsDismissed = false;
      control.cancelInput?.();
      tools.queryPending = false;
      control.queryOptions = { from: tools.from, wholeWord: false, sort: tools.sort };
      control.active = -1;
      tools.sync();
      if (previousQuery !== tools.queryValue()) {
        previousQuery = tools.queryValue();
        control.ensureData();
      }
      control.render();
    };
    tools.onProgrammaticInput = () => {
      tools.queryPending = false;
      if (control.inputPending) control.flushInput!();
    };
    tools.onCompStart = () => {
      tools.composing = true;
      tools.closeSuggestions();
    };
    tools.onCompEnd = () => {
      tools.composing = false;
    };
    tools.onPaste = () => {
      tools.suppressNextSuggest = true;
    };
    control.input.addEventListener('compositionstart', tools.onCompStart);
    control.input.addEventListener('compositionend', tools.onCompEnd);
    control.input.addEventListener('paste', tools.onPaste);
    tools.onInput = (event) => {
      tools.valueIndex = -1;
      control.input.value = tools.queryState.ingestDraft(control.input.value);
      const suppress = Boolean(
        tools.composing ||
          event?.isComposing ||
          tools.suppressNextSuggest ||
          (typeof event?.inputType === 'string' &&
            /^(?:delete|insertFromPaste|insertFromDrop|history)/.test(event.inputType))
      );
      tools.suppressNextSuggest = false;
      if (suppress) tools.closeSuggestions();
      else tools.suggest();
    };
    control.input.addEventListener('input', tools.onInput as EventListener, true);
    tools.onKeyboard = (event) => {
      if (
        event.target === tools.input &&
        event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        (event.code === 'Space' || event.key === ' ')
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        tools.suggest({ explicit: true });
        return;
      }
      if (
        !tools.datePicker?.open &&
        tools.popover.hidden &&
        ['ArrowDown', 'ArrowUp'].includes(event.key) &&
        [tools.filterButton, control.dateToggle].includes(
          event.target as HTMLButtonElement | null | undefined
        )
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.target === control.dateToggle) {
          control.dateToggle!.click();
          return;
        }
        tools.showMenu('filter');
        const choices = [...tools.popover.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
        (event.key === 'ArrowUp' ? choices.at(-1) : choices[0])?.focus({ preventScroll: true });
        return;
      }
      if (event.key === 'Escape' && tools.datePicker?.open) {
        if (tools.datePicker.element?.contains(event.target as Node)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        tools.datePicker.close();
        return;
      }
      if (
        event.target === tools.input &&
        tools.valuePicker() &&
        ['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const choices = tools.valueChoices();
        if (!choices.length) return;
        if (event.key === 'Enter') tools.selectValue(choices[Math.max(0, tools.valueIndex || 0)]);
        else {
          tools.valueIndex =
            ((tools.valueIndex ?? -1) + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) %
            choices.length;
          tools.renderValueChoices();
          tools.adapter.revealInScroller?.(
            control.results!.querySelector(`[data-value-index="${tools.valueIndex}"]`),
            control.results!
          );
        }
        return;
      }
      if (event.key === 'Enter' && tools.suggestionsAtBoundary && tools.suggestionIndex < 0)
        tools.closeSuggestions();
      if (
        event.target === tools.input &&
        event.key === '/' &&
        !tools.input.value &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        !event.isComposing
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        tools.suggest({ explicit: true });
        return;
      }
      if (
        event.target === tools.input &&
        event.key === 'ArrowDown' &&
        tools.suggestions.hidden &&
        !tools.valuePicker() &&
        !tools.input.value.trim() &&
        !control.hits?.length
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        tools.suggest({ explicit: true });
        return;
      }
      if (
        event.target === tools.input &&
        event.key === 'Enter' &&
        tools.suggestions.hidden &&
        !tools.valuePicker()
      ) {
        const draft = tools.queryState.ingestDraft(tools.input.value, { commit: true });
        if (draft !== tools.input.value) {
          event.preventDefault();
          event.stopImmediatePropagation();
          tools.setQuery(draft);
          tools.closeSuggestions();
          return;
        }
      }
      if (!tools.suggestions.hidden && ['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(event.key)) {
        UnifiedSearch.prototype.onKey.call(tools, event);
        event.stopImmediatePropagation();
        return;
      }
      if (!tools.popover.hidden && ['ArrowDown', 'ArrowUp', 'Escape'].includes(event.key)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.key === 'Escape') {
          tools.dismissFilterLayer();
          return;
        }
        const buttons = [...tools.popover.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')],
          index = buttons.indexOf(shadow.activeElement as HTMLButtonElement);
        buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus({
          preventScroll: true
        });
        return;
      }
      if (!tools.popover.hidden && event.key === 'Enter' && tools.popover.contains(event.target as Node)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        (event.target as Element).closest('button')?.click();
      }
    };
    shadow.addEventListener('keydown', tools.onKeyboard as EventListener, true);
    tools.onOutside = (event) => {
      if (!event.composedPath().includes(control.host)) {
        tools.closeMenu();
        if (!tools.suggestions.hidden) tools.dismissSuggestions();
      }
    };
    document.addEventListener('pointerdown', tools.onOutside);
    tools.menuOutsideGuard = blockOutsideMenuActivation(
      () => !tools.popover.hidden || Boolean(tools.datePicker?.open),
      (path) => path.includes(tools.popover) || path.includes(tools.datePicker?.element!),
      () => {
        tools.closeMenu();
        if (!tools.suggestions.hidden) tools.dismissSuggestions();
        if (tools.datePicker?.open) tools.datePicker.close(false);
      }
    );
    tools.onDate = () => {
      tools.closeMenu();
      tools.closeSuggestions();
    };
    control.dateToggle?.addEventListener('click', tools.onDate, true);
    tools.destroy = () => {
      globalThis.RCSFilterRail?.release?.(tools.senderChips);
      if (tools.destroyed) return;
      tools.destroyed = true;
      tools.menuOutsideGuard?.();
      control.input.removeEventListener('compositionstart', tools.onCompStart);
      control.input.removeEventListener('compositionend', tools.onCompEnd);
      control.input.removeEventListener('paste', tools.onPaste);
      control.input.removeEventListener('input', tools.onInput as EventListener, true);
      shadow.removeEventListener('keydown', tools.onKeyboard as EventListener, true);
      document.removeEventListener('pointerdown', tools.onOutside);
      control.dateToggle?.removeEventListener('click', tools.onDate, true);
      tools.closeSuggestions();
      tools.imageCache.clear();
      tools.senderChips.remove();
      tools.filterButton.remove();
      tools.overlay.remove();
      style.remove();
    };
    tools.sync();
    control.tools = tools;
    return tools;
  };
  UnifiedSearch.createRefreshButton = refreshButton;
  UnifiedSearch.createLoadingSkeleton = loadingSkeleton;
  globalThis.RCSUnifiedSearch = UnifiedSearch as unknown as RCSUnifiedSearchConstructor;
})();
